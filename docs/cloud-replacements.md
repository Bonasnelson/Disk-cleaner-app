# Replacing the cloud features: options and costs

The features below needed the previous vendor's server. They are hidden, and the app makes no
request to that server. Nothing here is built until you choose it.

Prices and terms were looked up on 18 December 2026. Check them again before you pay or ship.

## Summary

| Feature | Recommendation | Running cost |
| --- | --- | --- |
| Updates | GitHub Releases | none |
| Code signing (needed for smooth updates) | Apply to SignPath Foundation | none if accepted |
| Malware rules (YARA) | Publish a filtered rule file yourself | none |
| Threat Monitor | Feodo Tracker list, or leave hidden | none |
| Breach Monitor | Each user brings their own key, or leave hidden | none to you |
| Vulnerability Scanner | Leave hidden | none |
| Remote management and account | Drop | none |
| Diagnostics upload | Drop | none |

Sizes below compare the building work only: small is one module, large is a new product.

## Updates

- **GitHub Releases** (recommended, small). The app already contains the update library, which
  can read releases from a public repository at no cost. Turning it on means setting the
  `publish` entry in `electron-builder.yml`, the `updates` flag in `src/shared/features.ts`, and
  releasing each version there.
- **Risk to accept:** whoever controls the GitHub account controls what users install. Turn on
  two-factor sign-in before the first release.

## Code signing

Without a certificate, Windows warns people before they run the installer.

- **SignPath Foundation** (try first): free for open source projects. The certificate names
  SignPath Foundation as publisher, the whole project must be open source, builds must be
  automated, and you have to apply. Terms: <https://signpath.org/terms>
- **Azure Artifact Signing:** 5,000 signatures a month on the Basic tier. The official page did
  not show prices when read; other sites report 9.99 US dollars a month. Individuals must be in
  the US or Canada. Organisations in a longer list of countries, including the EU and UK, can
  also apply: <https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart>

## Malware rules (YARA)

The scanner still runs Defender and its own file checks. Only the downloaded rules are off.

- **Your own rule file** (recommended, small to medium). Build one file from
  [signature-base](https://github.com/Neo23x0/signature-base) or
  [YARA Forge](https://yarahq.github.io), attach it to a GitHub release and point the app at it.
- **Licences differ rule by rule.** Most of signature-base is under the Detection Rule License
  1.1, which allows commercial use if the author is credited. YARA Forge also collects rules
  under other licences, such as Elastic License 2.0, which would need filtering out.
- **Ongoing work:** rebuilding the file from time to time and checking for false alarms before
  publishing, since a bad rule can quarantine a good file.

## Threat Monitor

Watches network connections against a list of known bad addresses.

- **Feodo Tracker** (small to medium): its data is CC0, free for commercial use. It covers botnet
  control servers only. A third-party report says the list has barely changed lately, so check
  that before building.
- **URLhaus and ThreatFox:** broader, but commercial use may need a paid Spamhaus subscription.
- Terms for all three: <https://abuse.ch/terms-of-use/>. Download once a day at most and keep a
  copy, because the terms forbid high-volume automated access.

## Breach Monitor

Tells a user whether their email address appears in a known data breach. The data would come from
[Have I Been Pwned](https://haveibeenpwned.com/Subscription), which requires credit with a link.

- **User's own key** (recommended if you want the feature, medium). No cost or server for you,
  but few non-technical users will buy a key.
- **Your key behind your own server** (medium to large). From 4.39 US dollars a month (10
  lookups a minute) plus a server, from about 6 euros a month
  ([Hetzner](https://www.hetzner.com/cloud/cost-optimized)). Never put your key inside the app:
  anyone can extract it. You would be storing users' email addresses, with the privacy duties
  that brings.

## Vulnerability Scanner

Matched installed programs against public security flaws on the server.

- **Leave hidden** (recommended). Software Updater already offers newer versions of programs.
- **Match on the PC** (large): the [NVD API](https://nvd.nist.gov/developers/vulnerabilities) is
  free, but it identifies products by its own codes, and turning program names into those codes
  produces false alarms.

## Remote management and account

Controlled and cleaned PCs from a website. **Drop it** (recommended). Replacing it means a
server, a website, accounts, and the security of a system that can delete files and shut down
other people's computers: large, and not needed by someone cleaning their own PC.

## Diagnostics upload

Sent performance recordings to the vendor's support. **Drop it**; the recordings stay on the PC.
