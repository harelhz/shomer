# Releasing

The stores only accept uploads from the developer's account, so a release on GitHub is followed by a manual upload to each store.

## Filter list updates (automatic)

Every Sunday, [`update-lists.yml`](../.github/workflows/update-lists.yml):

1. raises the patch version and downloads the current lists;
2. compares each list with the last release, and stops if one lost over a quarter of its filters;
3. runs all tests in a real browser, and rebuilds both extensions from the source package to check that they are identical;
4. commits the version to `main`, publishes a GitHub release and opens an issue with the upload steps.

If anything fails, nothing is released and an issue is opened instead.

The release contains whatever is on `main`, so only merge what is ready to ship.

To run it at any time, open [the workflow](https://github.com/harelhz/shomer/actions/workflows/update-lists.yml) and press **Run workflow**. With **dry run** ticked, it builds and tests without releasing. To change the schedule, edit `cron` in the workflow; to pause it, use **⋯ → Disable workflow** on the same page.

## Other releases

1. Set `version` and `releaseDate` in `package.json` and add an entry to `CHANGELOG.md`.
2. Merge to `main`, then push a tag such as `v1.2.0`. [`release.yml`](../.github/workflows/release.yml) tests, builds and publishes it.
3. Upload the files from the GitHub release to the stores. Firefox also needs the source package.
