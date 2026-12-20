# Blanket Run productization plan

## Current baseline

- The React/Vite app builds and runs locally with the API.
- The API uses a JSON file store locally and has DynamoDB repositories for AWS.
- All nine API workflow tests pass, including atomic allocation and exclusive volunteer claims.
- The web client now accepts `VITE_API_BASE_URL`; local development keeps using the Vite `/api` proxy.
- The SAM CORS origin defaults to `http://localhost:5173` instead of accepting every origin. A hosted frontend origin must be supplied at deployment.
- The SAM template now defines Cognito email sign-in, role groups, and an API Gateway JWT authorizer. The web app has a Cognito sign-in/verification flow, enabled with `VITE_AUTH_MODE=cognito` and the two stack outputs in `.env`.
- The API creates a first-login profile from the API Gateway-validated Cognito claims. Users without an approved group receive only the VOLUNTEER role; roles are never accepted from a request body.

## Release sequence

### 1. Replace demo identity with real authentication — launch blocker

The initial Cognito path is implemented. API Gateway validates Cognito JWTs, and the API resolves the validated `sub` to a user profile. The API derives role from Cognito groups, never from a browser-supplied user ID or role.

Recommended first-release policy: volunteers may register; donor centres and shelters are provisioned or approved by an administrator. Keep the identity switcher and sample identities available only in local demo mode. Add profile onboarding for name, organisation, and service area, and an admin way to assign approved roles.

Remaining acceptance: deploy the stack, verify unauthenticated calls are rejected, verify group assignment for all roles, verify a user cannot act as another user, and confirm local demo mode still works. Donor/shelter/admin group assignment is currently performed by an AWS administrator in Cognito.

### 2. Provision AWS resources

In `ap-south-1`, deploy the SAM stack for API Gateway, Lambda, DynamoDB, and Cognito. Use a dedicated development profile, least-privilege permissions, and billing alerts. Set `AllowedOrigin` to the exact HTTPS frontend origin. Keep secrets and account-specific settings out of source control. Add the first administrator to the `ADMIN` Cognito group before relying on admin-only actions.

Acceptance: the deployed API health endpoint responds; users and workflow records persist in DynamoDB; Lambda logs contain request/error context without tokens or private shelter details.

### 3. Host the web app

Build with `VITE_AUTH_MODE=cognito`, `VITE_API_BASE_URL`, `VITE_COGNITO_USER_POOL_ID`, and `VITE_COGNITO_CLIENT_ID` set from the stack outputs, then deploy the static Vite output to Amplify Hosting or S3/CloudFront. Update SAM's `AllowedOrigin` to the final HTTPS origin.

Acceptance: a browser can sign in, load data, and complete the core workflow without relying on the Vite development proxy.

### 4. Production workflow and operational checks

- Test inventory creation and invalid quantities.
- Test shelter request creation and matching.
- Allocate stock and confirm inventory/request changes are atomic.
- Race two volunteer claims and confirm exactly one succeeds.
- Complete delivery and confirm quantities reconcile once.
- Check small-screen layouts, empty/error states, and role-specific navigation.
- Confirm demo identities cannot be used against the hosted API.

### 5. Launch package

Add the deployed URL, setup/deployment notes, architecture, screenshots, and known limits to the README. Prepare the short walkthrough using the deployed app and clearly identify sample data. Publish the repository only after checking that no credentials or personal data are committed.

## Not done yet

- AWS deployment, Cognito user/group provisioning, and a hosted frontend.
- AWS deployment and a hosted frontend.
- Deployed end-to-end acceptance checks and launch materials.

The app should not be presented as a public production service until the authentication blocker is complete. The current demo identity header is suitable only for the controlled local demo.
