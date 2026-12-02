# Mobile server and account switching

Expose the HTTPS deployment supplied at build time in Server Settings, alongside the current local presets. Save the selected server on the device. Clear the session when the server changes.

Use the existing CRM authentication for each account. Offer Caller, Admin, and Developer shortcuts on sign-in and remember the last successfully authenticated email per role and server. The server determines the account role. Keep passwords out of the remembered account data.

Add a Switch account action to authenticated screens. Caller and Admin use Pre-Leads. Developer sees a message directing them to Assigned Projects in the web CRM.

The approved approach remembers emails and uses the regular login for each switch. Retaining several simultaneous sessions would make switching faster and require separate secure session storage and expiry handling.
