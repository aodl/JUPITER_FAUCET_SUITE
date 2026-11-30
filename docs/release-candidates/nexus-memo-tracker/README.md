# Jupiter Memo Tracker for Network Nexus

Superseded by the [tracker gallery candidate](../nexus-tracker-gallery/README.md). This record preserves the earlier design and packages for review history.

Jupiter owns the tracker, signed source reads, cycle and burn semantics and rendering. The existing Memo Tracker pane and the dedicated document both use `createTrackerController`, the same Historian and ICP Index adapters and the same chart and burn-estimation implementation. The full site keeps the plain, dotted canister and neuron memo routes. The dedicated document handles only canonical canister principals. The Network Nexus host uses its existing typed composition path. IC Widgets and Historian packages do not change.

## Certified documents and composition

The existing Jupiter frontend certifies `/memo-tracker` and `/canister-watchlist` and their local assets. They are separate documents that do not initialize the Jupiter navigation, Relay setup or staking workflows. The documents allow only `https://5i3qr-tyaaa-aaaar-qcjaq-cai.icp.net` as a frame ancestor. The normal Jupiter site keeps its existing frame policy. The widget uses the same opener, embedder and resource policies as the site. A selected canister can be inspected in the full site through an external link, including a simulator link when indexed evidence supports its prefill.

The trusted host catalogue uses the certified canister origin `https://jufzc-caaaa-aaaar-qb5da-cai.icp.net`. The existing `www.jupiter-faucet.com` and principal gateway root returned matching certificate-v2 content from that canister in the production read-only check. The new paths were verified on the disposable gateway. The custom-domain copies of those paths will be verified if deployment is separately authorized.

The tracker accepts one `urn:ic:canister-selection` major 1 value containing `{ "canister": "<canonical principal>" }`. The sender clears the input by replacing its complete output set with an empty set. Wrong profiles, noncanonical strings, old generations and stale replies cannot replace the active view. The configured watchlist and initial canister live in the host dashboard. Chart data and current selector output stay transient. The watchlist itself makes no source requests. The standalone tracker supports manual selection and links such as `/memo-tracker?canister=ss2fx-dyaaa-aaaar-qacoq-cai&range=month`.

## Source observations

The canonical Historian is `j5gs6-uiaaa-aaaar-qb5cq-cai`. Query-signature verification remains enabled. The tracker first asks for the selected canister's overview. When tracked, it uses the same bounded source reads as the existing site. Balance samples carry their original timestamps and probe routes. The latest loaded balance sample is separate from the last reported probe and its result. The last successful sample may predate a failed probe. Endowment history, estimated burn and observed ICP transfers remain separate measurements. An observed transfer alone does not establish delivered cycles. All history means retained history available within the source and acquisition bounds.

| Reference | Historian overview | Tracking reason | Retained cycle points at observation |
| --- | --- | --- | ---: |
| Supplied example | Found | MemoCommitment | 7 |
| Network Nexus host | No tracked record | | |
| Subnet Activity | No tracked record | | |
| Membership Inspector | No tracked record | | |
| IC Node Map | No tracked record | | |
| Node Performance | No tracked record | | |
| Shared reviewer | Found | MemoCommitment | 8 |
| IC Widgets standalone | Found | MemoCommitment | 8 |

The actual example's latest two returned samples were 155,548,328,680,977 and 168,758,475,623,621 cycles, both through NNS Root status. Adding a configured watchlist row does not register it with Historian. If the five missing canisters need monitoring, evaluate a separate owner-authorized, finite enrollment using the existing cadence and probe routes. Bound the number of tracked canisters, account for sampling and retention cost, support revocation and obtain consent for any public balance exposure. This candidate includes no tracking or visibility change.

## Verification and package

Jupiter development started from maintained `master` at `ed756fa7ba17abfd918a89f63d3e20c827b057ec`. The local workspace did not expose the separately supplied source archive. The GitHub `master.zip` replacement was checked against the maintained revision and all eight requested tracker files matched. [Archive comparison](evidence/archive.log)

Build the Jupiter package from runtime `4cd4fa4eba52ace002ceec01b0a893e4181bb761` using the locked frontend command and the runtime-specific asset version. `SOURCE_DATE_EPOCH` pins the runtime commit timestamp. The two builds produced byte-identical Wasm and gzip files.

```sh
export SOURCE_DATE_EPOCH=$(git show -s --format=%ct 4cd4fa4eba52ace002ceec01b0a893e4181bb761)
ASSET_VERSION=frontend-nexus-4cd4fa4eba52 ./tools/scripts/build-canister jupiter-faucet-frontend
```

This is a frontend-only development candidate. It awaits separate production authorization. A previously saved dashboard remains available. The user can open the updated prepared example and select Canister fleet. The only future install targets for this milestone are the existing Jupiter frontend and Network Nexus host, subject to an operational preflight and release review.

The signed production queries identified Historian module `176ad7c4d21b038a8c51db5b5addf19cab3051a337f211f4dbb3675ed2658c64`. The example's latest two source timestamps were `1795990867122001487` and `1795384866888880183` nanoseconds since the Unix epoch. The desktop chart shows the source and observation clocks.

Chromium rehearsed the exact locally installed packages using the intended frame origins and signed, read-only source queries. The first tracked selection settled in 3.17 seconds with eight logical queries. Year and all history each issued eight queries in the sample. Returning to month reused already loaded data with zero queries. A held reply could not restore a cleared or untracked selection. An injected source failure recovered on Refresh. The saved dashboard restored the configured selector and binding. The independent document accepted a manually entered principal. The browser blocked the unauthorized parent and blocked framing of the ordinary Jupiter site inside Nexus. These are individual observations from a disposable gateway with real source data.

The 498 passing Jupiter frontend tests cover existing memo handling, charts and burn estimates. Two tests skipped as configured. All 19 Rust asset tests passed, including exact widget and ordinary site policies. The focused existing full-site browser tests passed for navigation and obsolete raw-memo responses. The public Candid interface remained compatible in both directions. [Jupiter frontend tests](evidence/frontend-tests.log) · [Rust asset tests](evidence/rust-tests.log) · [Existing full-site browser tests](evidence/full-site-browser.log)

[Exact frontend package manifest](manifest.json) · [Certified gateway headers](evidence/certified.log) · [Existing production domain headers](evidence/production-headers.log) · [Browser measurements](evidence/browser.json) · [Desktop](evidence/desktop.png) · [390 pixels](evidence/mobile.png) · [Actual cycle chart](evidence/cycles-chart.png)
