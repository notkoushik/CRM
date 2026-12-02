# Mobile Server and Account Switching Implementation Plan

> Use the Superpowers executing-plans or subagent-driven-development skill. Track each step with the checkboxes below.

**Goal** Bring the configured deployment and role-based account shortcuts into the Flutter sign-in flow.

**Architecture** Store emails with the API client’s existing server settings. Keep the backend authoritative for roles and route the authenticated Flutter view accordingly.

**Tech stack** Flutter, Dart, SharedPreferences, package:http.

**Spec** [Mobile server and account switching](../specs/2026-12-02-mobile-server-and-accounts-design.md)

## Server and account behavior

- [x] Add cases in `CRM_mobile/test/account_switching_test.dart` for server-specific email recall, saving the HTTPS preset, cookie clearing, discarding responses after a switch, and Developer sign-in without a Pre-Leads request.
- [x] Run the targeted suite with Flutter 3.44.2 and verify the behavioral failures.
- [x] Implement server and email persistence in `CRM_mobile/lib/core/api_client.dart`, role-aware login and logout in `CRM_mobile/lib/providers/pre_leads_controller.dart`, and the UI in `CRM_mobile/lib/main.dart`, `CRM_mobile/lib/ui/login_screen.dart`, and `CRM_mobile/lib/ui/pre_leads_screen.dart`.
- [x] Run the Flutter tests, Dart analysis, and Android build with the configured HTTPS deployment.
- [x] Run the npm checks in the required order. Lint, unit tests, and build passed. API tests reported five failures in contact and project workflows. Browser testing stopped after repeated failures at the shared login locator.

## Production sign-in correction

- [x] Reproduce an older saved Localhost address overriding the configured HTTPS build. Add assertions for the first auth request, the login address, and the Server Settings choices in `CRM_mobile/test/account_switching_test.dart`.
- [x] Use the configured deployment at startup, discard the old server session, and remove local settings choices in `CRM_mobile/lib/core/api_client.dart` and `CRM_mobile/lib/ui/login_screen.dart`.
- [x] Run Flutter tests with and without a configured deployment. Install the Vercel build over the existing Android installation and verify the active URL on the login screen.
