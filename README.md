# pinkshift

Intelligent model routing for Pi. Provider-specific Auto routes within one provider; general Auto routes only among explicitly enrolled providers. Manual physical model selections remain outside the router.

## Clean install

These steps load the extension from a trusted checkout; they are not an npm package installation.

1. Install Pi 1.11.0 and configure credentials for the provider you intend to use. Install [Bun](https://bun.sh/) and run `bun install --frozen-lockfile` from the checkout to install the matching development dependencies.
2. From the checkout, start Pi with the extension explicitly loaded:

   ```sh
   pi -e ./src/index.ts
   ```

   Alternatively, place the extension in a [Pi extension discovery location](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/extensions.md#extension-locations) and reload Pi. Project-local extensions require project trust. Extensions run with your full system permissions; install only trusted code.
3. Keep your physical model selected until you want routing. Open `/model` and select the provider's Auto entry to opt in. Provider-specific Auto does not require general Auto enrollment. Optional project restrictions in `.pi/pinkshift.json` can restrict providers; manual physical selections are not subject to those restrictions.

4. For cross-provider routing, run `/pinkshift`, toggle provider IDs, choose Save and confirm. Then select `pinkshift/pinkshift-auto` in `/model` (look for **Pinkshift General Auto**; if that provider namespace is occupied, it uses the first available `pinkshift-general`, `pinkshift-general-2`, etc.). Escape or declining confirmation cancels without saving. If enrollment changed in another dialog, reopen `/pinkshift` before saving; simultaneous saves are rejected rather than overwriting each other. Enrollment persists in `pinkshift/config.json` under Pi's resolved agent directory (`~/.pi/agent` by default, or `--agent-dir` / `PI_CODING_AGENT_DIR`). You can instead edit it as `{"providers":["provider-id"]}`. An absent or empty enrollment permits no general Auto requests; authenticated providers are not enrolled automatically.
5. Optionally add `.pi/pinkshift.json` in the project, for example `{"providers":["provider-id"]}`. It can only narrow general enrollment and also restricts provider-specific Auto. An empty array denies all Auto providers; omitting the file or `providers` leaves them unrestricted. Invalid configuration fails closed. Authentication and model eligibility are checked at dispatch.

Loading Pinkshift does not change the selected model, Pi settings, enrollment or spending behavior. Ordinary Pi compaction remains separate from router-induced compaction. To remove Pinkshift, stop loading the extension and remove its checkout or discovery entry; optionally delete the `pinkshift` directory under the agent directory and project `.pi/pinkshift.json`. Pinkshift does not modify Pi settings or credentials.

## P1 manual test procedure: provider Auto and physical-model preservation

Run the existing fake-catalog SDK tests with `bun test tests/p1-sdk.test.ts` after installing dependencies. They use disposable directories, an in-memory session and fake credentials, without paid inference. Create the scratch parent first if needed: `mkdir -p /tmp/sassywares/scratch`. The tests cover only part of the checks below; they do not establish that every manual QA item passes. Do not substitute a live provider for the fake catalog. Run remaining checks against a supported Pi version in disposable working and agent directories; do not use or modify your real settings, credentials or session history. Record the Pi version, fixture output and pass/fail for each check.

### P1-Q1 — context-safe dispatch

1. In the disposable fake catalog, configure eligible physical models with 272K and 1M context windows under one provider. Select that provider's Auto. Instrument physical requests and compaction/summary attempts.
2. Replay the 272K → 1M → 272K scenario with approximately 450K tokens of retained context, including the working headroom used by the fixture. Confirm that the request dispatches to the 1M model, no summary occurs and no request reaches the 272K target.
3. Repeat with Pi compaction disabled. Expect the same 1M dispatch, no summary and no smaller-model request.
4. Exercise a no-fit case. Confirm that recovery makes at most one safe compaction attempt only when enabled and permitted, then checks fit again before dispatch; otherwise it stops with an actionable explanation. An unsafe dispatch or repeated compaction is a failure.

### P1-Q2 — opt-in installation

1. In a fresh disposable setup, select a physical model and capture the settings, enrollment state and fake request counters. Install and reload Pinkshift without selecting Auto.
2. Confirm that Auto appears as a model choice, with no startup prompt, settings change, enrollment or extra inference. Send a test message and confirm the physical model still answers.
3. Select provider Auto explicitly and confirm subsequent dispatch is through an eligible physical model of that provider. Verify the request and summary logs rather than relying only on the selected model label.
