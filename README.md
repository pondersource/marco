<br>

<div align="center">
  <img src="public/icons/icon-rounded.svg" width="128" height="128" alt="Marco App Icon">
  <h1>Marco</h1>
</div>

<br>

Marco (as in [Marco Polo][1]) is an unhosted maps application that respects
your privacy and choices.

It allows users to connect their own remote storage to sync place bookmarks
across apps and devices. It also supports the decentralized sharing and
discovery of place photos (and soon reviews) via [Nostr][2].

## Try it

- [Ponder Source deployment](https://marco.pondersource.com), which this fork
  publishes
- [Original app](https://marco.earth)

Marco runs in any modern browser, and can be installed as a
[progressive web app][3] on phones and desktops. On mobile, open the URL above
and choose "Add to Home Screen" (iOS Safari) or "Install app" (Android Chrome);
Marco then launches full screen from its own icon.

## Repositories & Contributions

The upstream repository is available on both Gitea and ngit (git over Nostr),
and issues and pull requests are accepted on either:

- Gitea: https://gitea.kosmos.org/raucao/marco
- ngit: https://gitworkshop.dev/raucao@kosmos.org/relay.ngit.dev/marco

## Documentation

- [Development](doc/dev/development.md) — prerequisites, running locally,
  tests, linting, building and deployment
- [Nostr notes](doc/nostr/) — protocol and feature design documents
- Release notes live in [CHANGELOG.md](CHANGELOG.md); releases are cut with
  `scripts/release.sh` (see [the toolkit](tools/release/doc/adopting.md)).

## Deploying this fork

GitHub Actions builds and deploys the Ponder Source fork from `master` to
GitHub Pages. For other static hosts, route unknown paths to `index.html` so
client-side map links open directly.

OpenStreetMap account sign-in needs an OAuth client registered for the
deployment. Register a public OAuth client with the **Read user preferences**
(`read_prefs`) scope and the redirect URI
`https://marco.pondersource.com/oauth/osm/callback`.
Set the GitHub Actions repository variable `MARCO_OSM_CLIENT_ID` to the
client's public ID and rerun the Pages workflow.
Map browsing, place search and remoteStorage work without this client.

## License

[GNU Affero General Public License v3.0](LICENSE)

## Contact

E-Mail, Chat, Social, Lightning: [raucao@kosmos.org](mailto:raucao@kosmos.org)

[1]: https://en.wikipedia.org/wiki/Marco_Polo
[2]: https://nostr.org
[3]: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps
