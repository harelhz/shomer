Shomer {{VERSION}} has fresh filter lists. It passed all tests and is ready to upload. Don't unzip the files.

### Firefox

- [ ] Open the [upload page](https://addons.mozilla.org/developers/addon/shomer/versions/submit/) and upload [shomer-firefox-{{VERSION}}.zip](https://github.com/harelhz/shomer/releases/download/v{{VERSION}}/shomer-firefox-{{VERSION}}.zip)
- [ ] When asked about source code, choose **Yes** and upload [shomer-source-{{VERSION}}.zip](https://github.com/harelhz/shomer/releases/download/v{{VERSION}}/shomer-source-{{VERSION}}.zip)
- [ ] Paste the release notes, then click **Submit Version**:

  ```
  Updated all filter lists.
  ```

- [ ] Notes to reviewer:

  ```
  Only the filter lists changed. The source package includes them.
  Requirements: Node.js 22 and npm 10.
  1. npm ci
  2. npm run build:reproducible
  The result is artifacts/shomer-firefox-{{VERSION}}.zip, identical to the uploaded file.
  ```

### Chrome

- [ ] In the [developer dashboard](https://chrome.google.com/webstore/devconsole), open Shomer → **Package** → **Upload new package** and choose [shomer-chrome-{{VERSION}}.zip](https://github.com/harelhz/shomer/releases/download/v{{VERSION}}/shomer-chrome-{{VERSION}}.zip)
- [ ] Click **Submit for review**

If the last version is still in review at Chrome, skip Chrome this time. Skipping a week is fine: the next version includes everything in this one.

Close this issue when you're done.
