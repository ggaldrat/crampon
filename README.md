# Crampon

A private AI assistant that runs entirely on your phone or your Linux PC. Crampon picks the best model your device can run, installs it, and replaces it on its own when a better one is found. No account, no cloud: questions and answers stay on the device, apart from the Wikipedia lookups the assistant makes.

**Current version: 0.14 (test version), Android and Linux PC.**
Download: **https://crampon.blandy-studio.com/** (French page). Not on the Play Store.

To update on Android, install the new APK over the old one: uninstalling first erases your conversations.

During the test phase, Crampon sends usage data to the developer (speed, model, errors) along with your questions and its answers. Write nothing personal.

## How the model is chosen

- **Nightly bench.** Every night, a bench on the Crampon server asks each candidate model 22 questions in 10 languages with the phone app's settings, and scores the answers: [crampon.blandy-studio.com/banc/](https://crampon.blandy-studio.com/banc/).
- **Signed rules.** Every 6 hours, [`.github/workflows/crampon-veille.yml`](.github/workflows/crampon-veille.yml) computes, for each class of device, the models in order (by bench score, then speed). The rules are signed (Ed25519) and published on the [`veille-data`](https://github.com/ggaldrat/crampon/tree/veille-data) branch, then mirrored on [crampon.blandy-studio.com/regles/](https://crampon.blandy-studio.com/regles/). A new head needs a margin of 5 points and two runs in a row. Models that show their raw reasoning ("Thinking") are never chosen. A manual choice (`choix.csv` on `veille-data`) can set a head until the bench has finished its passes.
- **On the device.** The app installs the first model of its tier that is not too slow on this device (median of its last 3 answers) and has not failed here. It downloads on an unmetered connection only, switches when no conversation is open, checks a short answer, and deletes the old file.

## Repositories and branches

| Where | What |
|---|---|
| [`commun`](https://github.com/ggaldrat/crampon/tree/commun) branch of this repository | **The Android app (0.14)**, a fork of [PocketPal AI](https://github.com/a-ghorbani/pocketpal-ai) by Asghar Ghorbani (MIT), on [llama.rn](https://github.com/mybigday/llama.rn) and [llama.cpp](https://github.com/ggml-org/llama.cpp) |
| `main` branch | The rules computation (`veille/`) and its workflows; the older 1.22.0 app, kept for the phones that still run it |
| `veille-data` branch | Generated data: signed rules, bench scores, history |
| [ggaldrat/crampon-pc](https://github.com/ggaldrat/crampon-pc) | The Linux PC app, a fork of [Jan](https://github.com/janhq/jan) (Apache 2.0) |
| [ggaldrat/crampon-commun](https://github.com/ggaldrat/crampon-commun) | Code shared by both apps: question routing, tools (calculator, clock, Wikipedia), prompt, speed check, model replacement rule, version number |

## How it is built

The APK is tested, built and signed by [`.github/workflows/crampon-release.yml`](.github/workflows/crampon-release.yml) (run by hand on the `commun` branch; a push to `main` also publishes a GitHub release). Local build: `yarn install`, then in `android/`: `./gradlew assembleProdRelease`. Release signing reads `~/crampon/keys/signing.properties` (or the file named by `CRAMPON_SIGNING`), and falls back to the debug key without it.

## License

MIT, see [LICENSE](LICENSE).
