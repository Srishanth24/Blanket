# Role security

## Authentication

- Production API routes use the Cognito JWT authorizer configured on the HTTP API.
- The API derives the role from validated Cognito group claims. A request body cannot set or elevate a role.
- Accounts without an approved group receive the Volunteer role.
- The `x-demo-user-id` identity switch is for local demo mode. The deployed Lambda runs with `DATA_STORE=dynamodb`, which disables demo authentication and demo mutation routes.
- Role changes made through the admin People page update the Cognito group and mark the profile role as admin managed. The API checks that role on every request, so an old token cannot keep using the previous role after a successful change.

## Authorization matrix

| Capability | Volunteer | Donor | Shelter | Admin |
| --- | --- | --- | --- | --- |
| Overview | Own tasks and delivery history | Own stock and matching demand | Own requests and deliveries | Network-wide operations |
| Inventory list and changes | Denied | Own collection centre only | Denied | All centres |
| Shelter requests | Denied | Read requests for matching and allocation | Own shelter only; create and cancel own | All; create for an approved shelter |
| Request matches | Denied | Own inventory only | Denied | All inventory |
| Deliveries | Pending tasks and own tasks | Own centre deliveries | Deliveries for own requests | All deliveries |
| Claim, pickup, complete | Claim pending; update own claimed task | Denied | Denied | Can coordinate delivery updates |
| Cancel delivery | Own assigned delivery | Own centre, while pending | Own shelter delivery | All |
| Manage user roles | Denied | Denied | Denied | Assign Volunteer, Donor, or Shelter |

Donors can read shelter request details because matching a request to their own stock is part of their workflow. Volunteers can see the route details on pending tasks so they can decide what to claim. Shelter and volunteer delivery responses omit inventory records; non-admin delivery responses omit internal cross-role IDs.

## Verification

Run the API authorization and workflow suite with:

```powershell
npm test -w api
```

The suite covers role-specific reads and writes, cross-account inventory and delivery access, request visibility, match filtering, dashboard scoping, profile role escalation attempts, and stale-token behavior after an admin-managed role change. Frontend role pages are checked with:

```powershell
npm run build -w web
```

These automated tests exercise the API with simulated validated Cognito claims. They do not replace a live sign-in check with separate Cognito accounts for each role.
