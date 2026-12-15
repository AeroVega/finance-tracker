import {isNativeDriveSessionAdapter} from './drive-session-adapter.mjs';
import { sessionClaimDiagnostic } from "./session-claim-diagnostic.mjs";

export const SESSION_FORMAT = "finance-tracker-session";
export const SESSION_VERSION = 1;
export const DEFAULT_SESSION_TTL_MS = 120_000;
// Keep native failures private; inspect() remains a bounded status interface.
const inspectionCauses = new WeakMap();
const nativeCoordinators=new WeakMap(),ownershipCapabilities=new WeakMap();
// These helpers touch only private bookkeeping. They do not invoke callbacks or
// change public coordinator state/results.
const retireOwnership=coordinator=>{const state=nativeCoordinators.get(coordinator);if(state)state.epoch=Object.freeze({});};
const recordOwned=(coordinator,record,sessionId)=>{const state=nativeCoordinators.get(coordinator);if(state){if(sessionId!==undefined)state.sessionId=sessionId;state.record=record;}};
const observeInspection=(coordinator,result,sessionId)=>{
  const state=nativeCoordinators.get(coordinator);
  if(state&&state.sessionId!==null&&(sessionId===undefined||sessionId!==state.sessionId))retireOwnership(coordinator);
  return result;
};

export class SessionCoordinationError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : {cause});
    this.name = "SessionCoordinationError";
    this.code = code;
  }
}

function fail(code, message, sessionCheck, cause) {
  const error = new SessionCoordinationError(code, message, cause);
  if (sessionCheck) error.sessionCheck = sessionCheck;
  throw error;
}

function validRecord(record) {
  return Boolean(
    record &&
    record.format === SESSION_FORMAT &&
    record.version === SESSION_VERSION &&
    typeof record.sessionId === "string" &&
    record.sessionId.length > 0 &&
    (record.state === "active" || record.state === "released") &&
    Number.isSafeInteger(record.startedAt) &&
    Number.isSafeInteger(record.heartbeatAt) &&
    Number.isSafeInteger(record.expiresAt) &&
    record.expiresAt >= record.heartbeatAt &&
    record.startedAt <= record.heartbeatAt &&
    ((record.state === "active" && record.releasedAt === null) ||
      (record.state === "released" && Number.isSafeInteger(record.releasedAt) &&
        record.releasedAt >= record.heartbeatAt))
  );
}

function sameRecord(left, right) {
  return Boolean(left && right &&
    left.format === right.format &&
    left.version === right.version &&
    left.sessionId === right.sessionId &&
    left.state === right.state &&
    left.startedAt === right.startedAt &&
    left.heartbeatAt === right.heartbeatAt &&
    left.expiresAt === right.expiresAt &&
    left.releasedAt === right.releasedAt);
}

/**
 * Best-effort single-active-session coordinator.
 *
 * adapter.read() must return the complete session record or null when absent.
 * adapter.write(record) must durably replace the record or reject. It must not
 * claim atomic compare-and-swap semantics.
 *
 * Publication requires fresh assertCanWrite()/withWrite() verification. Within
 * an admitted write, immutable staging may use the live local lease guard. The
 * coordinator is not a server-enforced lock and cannot prevent all races.
 */
export class SessionCoordinator {
  #admittedWrites=0;
  constructor(options) {
    const settings = options || {};
    if (!settings.adapter ||
        typeof settings.adapter.read !== "function" ||
        typeof settings.adapter.write !== "function") {
      fail("invalid-adapter", "A readable and writable session adapter is required.");
    }
    this.adapter = settings.adapter;
    this.now = settings.now || Date.now;
    this.createSessionId = settings.createSessionId ||
      (() => globalThis.crypto.randomUUID());
    this.staleAfterMs = Number(settings.staleAfterMs || DEFAULT_SESSION_TTL_MS);
    this.clockSkewMs = Number(settings.clockSkewMs ?? 5_000);
    if (!Number.isSafeInteger(this.staleAfterMs) || this.staleAfterMs < 1 ||
        !Number.isSafeInteger(this.clockSkewMs) || this.clockSkewMs < 0) {
      fail("invalid-timing", "Session timing settings are invalid.");
    }
    this.operationGeneration = 0;
    this.session = null;
    this.ownership = "unowned";
    this.releasing = false;
    this.writeQueue = Promise.resolve();
    this.sessionQueue = Promise.resolve();
    this.activeWrites = 0;
    this.releaseFinalizing = false;
    if(new.target===SessionCoordinator&&isNativeDriveSessionAdapter(this.adapter))nativeCoordinators.set(this,{epoch:Object.freeze({}),adapter:this.adapter,queue:this.sessionQueue,sessionId:null,record:null,disabled:false,now:this.now,createSessionId:this.createSessionId,staleAfterMs:this.staleAfterMs,clockSkewMs:this.clockSkewMs});
  }

  cancelPending() {
    this.operationGeneration++;
    retireOwnership(this);this.ownership = "unknown";
    this.heartbeatStop?.();
    this.adapter.cancelPending?.();
  }

  operationGuard() {
    const generation = this.operationGeneration;
    return () => {
      if (generation !== this.operationGeneration) fail("session-operation-cancelled", "Session acquisition was cancelled. Preserve the folder and marker.");
    };
  }

  get canWrite() {
    return this.ownership === "owned" && Boolean(this.session);
  }

  async inspect() {
    let record;
    try {
      record = await this.adapter.read();
    } catch (error) {
      // Preserve a safe diagnostic so the UI can distinguish Drive read,
      // malformed-marker, and authorization failures without weakening the
      // fail-closed ownership decision.
      const result = {
        status: "unknown",
        record: null,
        errorCode: typeof error?.code === "string" ? error.code : "session-read-failed",
        sessionCheck: sessionClaimDiagnostic(error)?.check || "coordinator-read-failed"
      };
      inspectionCauses.set(result, error);
      return observeInspection(this,result);
    }
    if (record === null) return observeInspection(this,{ status: "absent", record: null });
    if (!validRecord(record)) return observeInspection(this,{ status: "ambiguous", record: null });

    const now = this.now();
    if (record.heartbeatAt > now + this.clockSkewMs) {
      return observeInspection(this,{ status: "ambiguous", record });
    }
    if (record.state === "released") return observeInspection(this,{ status: "released", record });
    if (now - record.heartbeatAt >= this.staleAfterMs ||
        record.expiresAt <= now) {
      return observeInspection(this,{ status: "stale", record });
    }
    return observeInspection(this,{ status: "active", record },nativeCoordinatorCurrent(this)?record.sessionId:undefined);
  }

  makeRecord(sessionId, state = "active", startedAt = this.now()) {
    const heartbeatAt = this.now();
    return {
      format: SESSION_FORMAT,
      version: SESSION_VERSION,
      sessionId,
      state,
      startedAt,
      heartbeatAt,
      expiresAt: heartbeatAt + this.staleAfterMs,
      releasedAt: null
    };
  }

  async verifyWrittenRecord(expected, failureCode) {
    let actual;
    try {
      actual = await this.adapter.read();
    } catch (cause) {
      retireOwnership(this);this.ownership = "unknown";
      fail(failureCode, "Session ownership could not be verified after the write. All writes are disabled.",
        sessionClaimDiagnostic(cause)?.check || "coordinator-read-failed", cause);
    }
    if (!sameRecord(actual, expected)) {
      retireOwnership(this);this.ownership = "unknown";
      fail(failureCode, "The session record changed or could not be verified. All writes are disabled.", "coordinator-record-changed");
    }
  }

  // Session-marker operations must serialize with each other, not with the
  // full transaction queue: a slow upload must not starve its own heartbeat.
  withSessionOperation(operation) {
    const assertCurrent = this.operationGuard();
    const queue=this.sessionQueue;
    const run = queue.then(() => { assertCurrent(); return operation(); });
    const nextQueue=run.catch(() => undefined);this.sessionQueue = nextQueue;
    const owned=nativeCoordinators.get(this);if(owned){if(queue!==owned.queue)owned.disabled=true;owned.queue=nextQueue;}
    return run;
  }

  start() {
    if (this.releasing) return Promise.reject(new SessionCoordinationError("not-owner", "Session handoff is in progress."));
    return this.withSessionOperation(() => this._start());
  }

  async _start() {
    const assertCurrent = this.operationGuard();
    if (this.releasing) fail("not-owner", "Session handoff is in progress.");
    if (this.canWrite) return this.session;
    retireOwnership(this);
    const current = await this.inspect();
    assertCurrent();
    if (current.status === "active") fail("session-active", "Another active session is already registered. End that session before switching devices.");
    if (current.status === "stale") fail("stale-session", "A session appears stale. Automatic takeover is disabled; use the explicit stale-session recovery flow.");
    if (current.status === "ambiguous" || current.status === "unknown") {
      retireOwnership(this);this.ownership = "unknown";
      if (current.errorCode === "authorization-required") {
        fail("authorization-required", "Google authorization is required to inspect the existing Drive session. Reconnect to Google; no session or stored data was changed. Writes remain disabled.", current.sessionCheck, inspectionCauses.get(current));
      }
      const detail = current.errorCode ? " Drive check failed (" + current.errorCode + ")." : "";
      fail("ownership-unknown", "The existing session state cannot be trusted. Writes are disabled." + detail, current.sessionCheck || "coordinator-record-changed", inspectionCauses.get(current));
    }

    const requestedSessionId=String(this.createSessionId());
    const record = this.makeRecord(requestedSessionId);
    this.session = record;
    retireOwnership(this);this.ownership = "unknown";
    try {
      assertCurrent();
      await this.adapter.write(record);
      assertCurrent();
    } catch (cause) {
      retireOwnership(this);this.ownership = "unknown";
      assertCurrent();
      const detail = typeof cause?.code === "string" && /^[a-z][a-z0-9-]{0,95}$/.test(cause.code) ? " (" + cause.code + ")" : "";
      fail("ownership-unknown", "The session claim could not be confirmed" + detail + ". Preserve the folder and marker. Do not retry creation or switch devices.",
        sessionClaimDiagnostic(cause)?.check || "coordinator-claim-write-failed", cause);
    }
    await this.verifyWrittenRecord(record, "ownership-unknown");
    assertCurrent();
    this.session = record;
    this.ownership = "owned";recordOwned(this, record, requestedSessionId);
    return record;
  }

  recoverStale(options) {
    if (this.releasing) return Promise.reject(new SessionCoordinationError("not-owner", "Session handoff is in progress."));
    return this.withSessionOperation(() => this._recoverStale(options));
  }

  async _recoverStale(options) {
    retireOwnership(this);
    const assertCurrent = this.operationGuard();
    if (this.releasing) fail("not-owner", "Session handoff is in progress.");
    if (!options || options.confirm !== true) {
      fail("confirmation-required", "Explicit confirmation is required to recover a stale session.");
    }
    // Takeover (owner direction, 2026-11-30): an explicit Open also replaces a
    // live session of another tab or device, so nobody has to release first.
    // The displaced page fails its next ownership check before any write.
    // Ambiguous, malformed and unreadable markers still refuse.
    const takeover = options.takeover === true && options.expectedSessionId === undefined;
    const current = await this.inspect();
    assertCurrent();
    if (current.status !== "stale" && !(takeover && current.status === "active")) {
      retireOwnership(this);this.ownership = "unknown";
      fail("not-stale", "The session is not conclusively stale. Recovery was refused.");
    }
    // A caller reclaiming its own expired session names it; any other
    // session's marker, even if stale, is refused. The re-read below must
    // match this same record.
    if (options.expectedSessionId !== undefined &&
        (typeof options.expectedSessionId !== "string" || !options.expectedSessionId ||
         current.record.sessionId !== options.expectedSessionId)) {
      retireOwnership(this);this.ownership = "unknown";
      fail("ownership-lost", "The stale session belongs to another tab or device. Recovery was refused.", "coordinator-record-changed");
    }

    // Re-read immediately before the takeover. This narrows, but cannot remove,
    // the race because the Drive update path has no tested atomic precondition.
    let latest;
    try {
      latest = await this.adapter.read();
      assertCurrent();
    } catch (cause) {
      retireOwnership(this);this.ownership = "unknown";
      fail("ownership-unknown", "The stale session could not be rechecked. Recovery was refused.", "coordinator-read-failed", cause);
    }
    if (!sameRecord(latest, current.record) ||
        (!takeover && this.now() - latest.heartbeatAt < this.staleAfterMs) ||
        latest.state !== "active") {
      retireOwnership(this);this.ownership = "unknown";
      fail("ownership-unknown", "The session changed during stale-session recovery. Writes remain disabled.", "coordinator-record-changed");
    }

    const requestedSessionId=String(this.createSessionId());
    const record = this.makeRecord(requestedSessionId);
    this.session = record;
    retireOwnership(this);this.ownership = "unknown";
    try {
      assertCurrent();
      await this.adapter.write(record);
      assertCurrent();
    } catch (cause) {
      retireOwnership(this);this.ownership = "unknown";
      fail("ownership-unknown", "The recovery write could not be confirmed. Writes are disabled.", "coordinator-recovery-write-failed", cause);
    }
    await this.verifyWrittenRecord(record, "ownership-unknown");
    assertCurrent();
    this.session = record;
    this.ownership = "owned";recordOwned(this, record, requestedSessionId);
    return record;
  }

  resume() {
    if (this.releasing) return Promise.reject(new SessionCoordinationError("not-owner", "Session handoff is in progress."));
    return this.withSessionOperation(() => this._resume());
  }

  async _resume() {
    retireOwnership(this);
    const assertCurrent = this.operationGuard();
    if (this.releasing) fail("not-owner", "Session handoff is in progress.");
    if (!this.session) fail("no-session-context", "This page has no prior session identity to revalidate.");
    const expectedSessionId = this.session.sessionId;
    const current = await this.inspect();
    assertCurrent();
    if (current.status === "active" && current.record.sessionId === expectedSessionId) {
      this.session = current.record;
      this.ownership = "owned";recordOwned(this, current.record, expectedSessionId);
      return this.session;
    }
    if (current.status === "stale" && current.record.sessionId === expectedSessionId) {
      retireOwnership(this);this.ownership = "unknown";
      fail("stale-session", "This session's heartbeat expired. Use explicit stale-session recovery before writing.");
    }
    if (current.status === "released" && current.record.sessionId === expectedSessionId) {
      this.session = null;
      retireOwnership(this);this.ownership = "released";
      fail("session-released", "This session has already been released.");
    }
    if (current.status === "unknown" && current.errorCode === "authorization-required") {
      retireOwnership(this);this.ownership = "unknown";
      fail("authorization-required", "Google authorization is required to revalidate this Drive session. Reconnect to Google; the existing session and stored data were not changed. Writes remain disabled.", current.sessionCheck, inspectionCauses.get(current));
    }
    retireOwnership(this);this.ownership = "unknown";
    fail("ownership-lost", "The prior session identity could not be revalidated. Writes remain disabled.", current.sessionCheck || "coordinator-record-changed", inspectionCauses.get(current));
  }

  async heartbeat() {
    return this.withSessionOperation(async () => {
      if (!this.canWrite || this.releaseFinalizing) fail("not-owner", "This session does not own an available active session record.");
      const current = await this.inspect();
      if (current.status !== "active" || current.record.sessionId !== this.session.sessionId) {
        retireOwnership(this);this.ownership = "unknown";
        fail("ownership-lost", "Session ownership is no longer verified. Writes are disabled.", current.sessionCheck || "coordinator-record-changed", inspectionCauses.get(current));
      }

      if (!this.canWrite) fail("ownership-unknown", "Ownership was lost while checking the heartbeat.", "coordinator-record-changed");
      const heartbeatAt = this.now();
      const record = {
        ...this.session,
        heartbeatAt,
        expiresAt: heartbeatAt + this.staleAfterMs,
        releasedAt: null
      };
      try {
        await this.adapter.write(record);
      } catch (cause) {
        retireOwnership(this);this.ownership = "unknown";
        fail("ownership-unknown", "The heartbeat could not be confirmed. Writes are disabled until ownership is re-established.", "coordinator-heartbeat-write-failed", cause);
      }
      await this.verifyWrittenRecord(record, "ownership-unknown");
      if (!this.canWrite) fail("ownership-unknown", "Ownership was lost while verifying the heartbeat.", "coordinator-record-changed");
      this.session = record;recordOwned(this,record);
      return record;
    });
  }

  startHeartbeat(options) {
    const settings = options || {};
    const intervalMs = Number(settings.intervalMs || Math.floor(this.staleAfterMs / 3));
    if (!this.canWrite || this.releasing) fail("not-owner", "Acquire a verified session before starting heartbeats.");
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs >= this.staleAfterMs) {
      fail("invalid-timing", "The heartbeat interval must be positive and shorter than the session expiry window.");
    }
    if (this.heartbeatStop) this.heartbeatStop();
    const setIntervalImpl = settings.setIntervalImpl || globalThis.setInterval;
    const clearIntervalImpl = settings.clearIntervalImpl || globalThis.clearInterval;
    const isOnline = settings.isOnline || (() =>
      typeof globalThis.navigator === "undefined" || globalThis.navigator.onLine !== false);
    const onError = typeof settings.onError === "function" ? settings.onError : () => {};
    if (typeof setIntervalImpl !== "function" || typeof clearIntervalImpl !== "function") {
      fail("timer-unavailable", "Heartbeat scheduling is unavailable.");
    }
    let stopped = false;
    const timer = setIntervalImpl(async () => {
      if (stopped) return;
      if (!isOnline()) {
        retireOwnership(this);this.ownership = "unknown";
        stopped = true;
        clearIntervalImpl(timer);
        this.heartbeatStop = null;
        onError(new SessionCoordinationError("offline", "The page went offline. Writes are disabled."));
        return;
      }
      try {
        await this.heartbeat();
      } catch (error) {
        // A tick already queued when orderly release stopped the timer must
        // not overwrite the successful released status with a late error.
        if (stopped) return;
        stopped = true;
        clearIntervalImpl(timer);
        this.heartbeatStop = null;
        onError(error);
      }
    }, intervalMs);
    this.heartbeatStop = () => {
      if (stopped) return;
      stopped = true;
      clearIntervalImpl(timer);
      this.heartbeatStop = null;
    };
    return this.heartbeatStop;
  }

  assertCanStage({online=true}={}) {
    // Immutable staging cannot change the authoritative root. Within an already
    // remotely verified write, use the live local lease; publication still
    // performs a fresh remote ownership check. Heartbeat failures invalidate it.
    if(!online){retireOwnership(this);this.ownership="unknown";fail("offline","Offline writes are prohibited.");}
    if(!this.canWrite||this.#admittedWrites<1||this.releaseFinalizing)
      fail("not-owner","Immutable staging requires an active verified write.");
    const now=this.now();
    if(this.session.expiresAt<=now||now-this.session.heartbeatAt>=this.staleAfterMs||this.session.heartbeatAt>now+this.clockSkewMs){
      retireOwnership(this);this.ownership="unknown";fail("stale-session","The local session lease expired. Reconnect before writing.");
    }
  }

  async assertCanWrite(options) {
    // Offline invalidation must remain immediate, including during an in-flight
    // heartbeat. Online inspections share the marker queue so our own heartbeat
    // cannot change the metadata bracket of an admitted write guard.
    if (options?.online === false) return this._assertCanWrite(options);
    return this.withSessionOperation(() => this._assertCanWrite(options));
  }

  async _assertCanWrite(options) {
    if (options && options.online === false) {
      retireOwnership(this);this.ownership = "unknown";
      fail("offline", "Offline writes are prohibited. Reconnect and re-establish the session before writing.");
    }
    if (!this.canWrite || this.releaseFinalizing || (this.releasing && this.activeWrites === 0)) {
      fail("not-owner", "No verified active session is available to this page.");
    }
    const current = await this.inspect();
    if (!this.canWrite || current.status !== "active" || current.record.sessionId !== this.session.sessionId) {
      retireOwnership(this);this.ownership = "unknown";
      fail("ownership-lost", "The active session could not be verified. Writes are disabled.", current.sessionCheck || "coordinator-record-changed", inspectionCauses.get(current));
    }
    return true;
  }

  withWrite(operation, options) {
    if (this.releasing) {
      return Promise.reject(new SessionCoordinationError("not-owner", "Session handoff is in progress; new writes are disabled."));
    }
    if (typeof operation !== "function") {
      return Promise.reject(new SessionCoordinationError("invalid-operation", "A write operation is required."));
    }
    const run = this.writeQueue.then(async () => {
      this.activeWrites++;
      try {
        await this.assertCanWrite(options);
        this.#admittedWrites++;
        try{return await operation();}finally{this.#admittedWrites--;}
      } finally {
        this.activeWrites--;
      }
    });
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  async release({ beforeRelease = () => {} } = {}) {
    if (typeof beforeRelease !== "function") fail("invalid-operation", "A release verification callback is required.");
    if (!this.canWrite || this.releasing) fail("not-owner", "This page does not own a releasable session.");
    // Close admission, but keep admitted transaction guards and heartbeats
    // alive until the transaction queue has drained.
    this.releasing = true;
    try {
      await this.writeQueue;
      return await this.withSessionOperation(async () => {
        await beforeRelease();
        retireOwnership(this);this.releaseFinalizing = true;
        const current = await this.inspect();
        if (!this.canWrite || current.status !== "active" || current.record.sessionId !== this.session.sessionId) {
          retireOwnership(this);this.ownership = "unknown";
          fail("ownership-lost", "The session cannot be safely released because ownership is no longer verified.", current.sessionCheck || "coordinator-record-changed", inspectionCauses.get(current));
        }
        if (this.heartbeatStop) this.heartbeatStop();
        const record = {
          ...this.session,
          state: "released",
          releasedAt: this.now()
        };
        try {
          await this.adapter.write(record);
        } catch (cause) {
          retireOwnership(this);this.ownership = "unknown";
          fail("release-unconfirmed", "Session release could not be confirmed. Do not switch devices yet.", undefined, cause);
        }
        await this.verifyWrittenRecord(record, "release-unconfirmed");
        this.session = null;
        retireOwnership(this);this.ownership = "released";
        return { released: true };
      });
    } finally {
      this.releasing = false;
      this.releaseFinalizing = false;
    }
  }
}

// Capture native descriptor identities once; accessors are compared, never
// executed, when deciding whether a custom coordinator can enter this path.
const nativeDescriptors=Object.getOwnPropertyDescriptors(SessionCoordinator.prototype);
const ownValue=(object,key)=>{if(object===null||object===undefined)return undefined;const d=Object.getOwnPropertyDescriptor(object,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;};
function nativeCoordinatorCurrent(coordinator) {
  const state=nativeCoordinators.get(coordinator);
  if(!state||state.disabled||Object.getPrototypeOf(coordinator)!==SessionCoordinator.prototype)return false;
  for(const [key,expected]of Object.entries(nativeDescriptors)){
    if(key==='constructor')continue;
    if(Object.hasOwn(coordinator,key))return false;
    const actual=Object.getOwnPropertyDescriptor(SessionCoordinator.prototype,key);
    if(!actual||actual.value!==expected.value||actual.get!==expected.get||actual.set!==expected.set)return false;
  }
  return ownValue(coordinator,'adapter')===state.adapter&&isNativeDriveSessionAdapter(state.adapter)&&
    ownValue(coordinator,'sessionQueue')===state.queue&&
    ownValue(coordinator,'session')===state.record&&ownValue(coordinator,'now')===state.now&&
    ownValue(coordinator,'createSessionId')===state.createSessionId&&
    ownValue(coordinator,'staleAfterMs')===state.staleAfterMs&&ownValue(coordinator,'clockSkewMs')===state.clockSkewMs;
}
export const getNativeOwnershipCapability=guard=>ownershipCapabilities.get(guard)??null;
export function createNativeOwnershipGuard(coordinator,{isOnline=()=>true}={}) {
  if(!nativeCoordinatorCurrent(coordinator)||typeof isOnline!=='function')return null;
  const guard=async()=>{await coordinator.assertCanWrite({online:isOnline()});};
  const capability=Object.freeze({
    isCurrent:()=>nativeCoordinatorCurrent(coordinator),
    capture(){
      if(!nativeCoordinatorCurrent(coordinator))fail('verification-scope-closed','Native ownership behavior changed.');
      const state=nativeCoordinators.get(coordinator),epoch=state.epoch,
        sessionId=ownValue(state.record,'sessionId'),generation=ownValue(coordinator,'operationGeneration');
      let failure=null;
      const check=()=>{
        if(failure)throw failure;
        try{
          const online=isOnline();
          if(!nativeCoordinatorCurrent(coordinator))fail('verification-scope-closed','Native ownership behavior changed.');
          const now=Reflect.apply(state.now,coordinator,[]);
          if(!nativeCoordinatorCurrent(coordinator)||state.epoch!==epoch||
             ownValue(coordinator,'operationGeneration')!==generation||
             ownValue(coordinator,'ownership')!=='owned'||!sessionId||
             ownValue(state.record,'sessionId')!==sessionId||
             ownValue(coordinator,'releaseFinalizing')||
             (ownValue(coordinator,'releasing')&&ownValue(coordinator,'activeWrites')===0)||!online)
            fail('verification-scope-closed','Native ownership lifetime changed.');
          const expiresAt=ownValue(state.record,'expiresAt'),heartbeatAt=ownValue(state.record,'heartbeatAt');
          if(!Number.isFinite(now)||!Number.isSafeInteger(expiresAt)||!Number.isSafeInteger(heartbeatAt)||
             expiresAt<=now||now-heartbeatAt>=state.staleAfterMs||heartbeatAt>now+state.clockSkewMs)
            fail('stale-session','The local session lease expired during receipt verification.');
        }catch(error){failure=error;throw error;}
      };
      check();return check;
    }
  });
  ownershipCapabilities.set(guard,capability);return guard;
}
export function wrapNativeOwnershipGuard(guard) {
  const wrapper=async()=>{await guard();};
  const capability=ownershipCapabilities.get(guard);
  if(capability)ownershipCapabilities.set(wrapper,capability);
  return wrapper;
}
