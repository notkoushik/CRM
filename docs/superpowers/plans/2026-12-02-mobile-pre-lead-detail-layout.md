# Mobile Pre-Lead Detail Layout

Keep the note composer usable above the keyboard, display all lead action labels at phone widths, and render note cards with their content and role styling.

- [x] Reproduce the keyboard overflow, clipped actions, and rounded-border paint failure in `CRM_mobile/test/pre_lead_detail_layout_test.dart` using a phone-size viewport and fixture data.
- [x] Update `CRM_mobile/lib/ui/pre_lead_detail_screen.dart` so the actions and timeline share a scroll view, the composer can scroll within its available height, and note border colors are painted independently.
- [x] Verify the detail screen with the Flutter suite, run Dart analysis, and install the updated Android build on the connected phone.
