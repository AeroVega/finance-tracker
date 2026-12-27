# Google Cloud setup for synthetic acceptance

This guide describes the three values needed by the synthetic tools: a web OAuth client ID, a restricted browser API key, and the Cloud project number. It does not configure production ledger storage.

## Before you start

Use a Google account that owns or can access the private Drive folder. Keep this project for the Finance Tracker prototype. Do not put the folder ID, credentials, access tokens, or financial records in this public repository.

**Current entry point:** use the [main workspace](../index.html#storage) after a separately authorized deployment. Confirm Settings → Pages, the latest Actions deployment, and the full source commit before testing. The site is one shared deployment. Its web origin is `https://aerovega.github.io`. The original manually configured probe UI was retired in the [prototype cleanup](archive/PROBES_AND_PR_REPORTS.md); its historical result below remains unchanged.

## 1. Create a Cloud project

1. Sign in to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project, for example **Finance Tracker Prototype**, or select a project you already own.
3. Keep using this same project for APIs, OAuth, the API key, and the Picker App ID.

## 2. Enable the APIs

In **APIs & Services → Library**, enable:

- **Google Drive API**
- **Google Picker API**

## 3. Configure the OAuth consent screen

Open **Google Auth Platform**. If prompted, choose **Get started**.

1. Under **Branding**, use a clear app name such as **Finance Tracker Prototype** and select your support email.
2. Under **Audience**, choose **External** for a personal Google account. Add the Google account that owns the Drive folder to **Test users**. Keep the app in **Testing** for this prototype.
3. Under **Data Access**, add only this Drive scope:

   `https://www.googleapis.com/auth/drive.file`

This scope lets the app create files and work with files the user selects or opens through Google Picker. Do not choose the broader full-Drive scope. Google categorizes `drive.file` as non-sensitive and recommends using it with Picker. See [Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## 4. Create the OAuth web client ID

In **Google Auth Platform → Clients**, create a client with application type **Web application**.

Under **Authorized JavaScript origins**, add the site origin only (no path):

```
https://aerovega.github.io
```

Confirm this matches the address shown under the repository's **Settings → Pages** before using the deployed probe. For local development, add `http://localhost` and the specific localhost port origin used by the development server.

This browser token flow does not use a redirect URI or a client secret. Copy the client ID, which usually ends in `.apps.googleusercontent.com`. Never place a client secret in browser code.

## 5. Create and restrict the browser API key

In **APIs & Services → Credentials**, choose **Create credentials → API key**. Edit its restrictions:

**Application restrictions → Websites**

Add both:

```
https://aerovega.github.io/*
https://docs.google.com/*
```

The Picker dialog is hosted on `docs.google.com`, so that referrer must be allowed. Add the localhost referrer only while testing locally.

**API restrictions → Restrict key**

Allow only:

- **Google Picker API**
- **Google Drive API**

Google documents these restrictions in its [web Picker setup guide](https://developers.google.com/workspace/drive/picker/guides/web-picker). The API key is visible to browser users by design, so keep these restrictions enabled. Do not commit the key to the repository.

## 6. Find the Cloud project number

Open **IAM & Admin → Settings** in the same project and copy the numeric **Project number**. Do not use the project ID. The probe passes this number to Google Picker as its App ID.

## 7. Configure the deployed synthetic tools

The current tools use public configuration stamped by `.github/workflows/deploy-pages.yml`, rather than fields in the retired probe UI. The owner configures `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_PICKER_API_KEY` as repository variables or secrets. The workflow's `build` job reads them and has no environment, so values stored only on the `github-pages` environment are not visible to it. The workflow supplies the reviewed public project number. Confirm it belongs to the same project before deploying. Never place a client secret or token in these values.

After a separately authorized deployment, open the [main workspace](../index.html#storage), verify its full source SHA, then use **Create a new folder** (Home, or More once a folder is open) and select a new empty synthetic folder. The workspace signs in with Google, uses Picker, saves invented data and verifies it. Stage one correction, save, and independently reopen. Supported CSV imports and encrypted backup and restore are also available in the workspace. The [archived owner acceptance guide](archive/OWNER_ACCEPTANCE_2026-11-24.md) records the original procedure.

Do not remove files from an earlier test to make a folder look empty. Preserve failed or uncertain copies and choose a new folder when the guide requires one. See [configuration review and remaining owner checks](GOOGLE_DRIVE_CONFIGURATION.md).

## Recorded live test result

**User-confirmed PASS (2026-10-24, user's local date):** The probe was run from the deployed GitHub Pages site on an iPad. The owner authorized with the configured test-user account, selected the intended private folder `finance-tracker-database`, observed the invented JSON file in that folder, saw the exact read-back PASS, and approved deletion. The page reported the temporary file was deleted. The owner then rotated the restricted API key, removed the old key, updated their private note, and reran the probe successfully.

This establishes the tested create/read-back/confirmed-delete path only. It does not validate cross-device synchronization, conflict safety, recovery, or production ledger storage. No real financial data was used. Do not add credentials or folder IDs to this repository.

## Cost note

Google's [Drive API usage-limits page](https://developers.google.com/workspace/drive/api/guides/limits) currently says standard Drive API use is available at no additional cost. Google also says charges for use above quota limits are planned for later in 2026. This personal synthetic check should use ordinary API requests; do not request a quota increase or enable billing just for the probe. Recheck Google's current terms and limits before production.

*Setup guidance checked 2026-10-21.*
