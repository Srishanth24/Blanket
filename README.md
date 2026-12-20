# Blanket Run

**Winter relief coordination for collection centres, shelters, volunteers, and administrators.**

Blanket Run brings winter supply inventory, shelter requests, matching, and last-mile delivery tracking into one role-based workspace. Donors record stock and match it to shelter needs. Shelters manage their requests. Volunteers claim and complete delivery tasks. Administrators coordinate the network and approve account roles.

> Portfolio project. The local demo uses sample identities and data. The AWS-backed mode uses Cognito authentication and a deployed API; it is not a public self-service production service.

## Features

- Role-specific workspaces and navigation for Volunteers, Donors, Shelters, and Admins.
- Supply tracking by category, quantity, and collection area.
- Shelter requests with urgency, remaining quantities, and matching stock.
- Allocation that reserves inventory and creates a delivery task atomically.
- Volunteer task claiming and pickup/delivery status updates.
- Admin People screen for assigning Volunteer, Donor, or Shelter access to registered accounts.
- Local file-backed demo mode and AWS-backed Cognito/DynamoDB mode.

## Role access

| Role | Main workspace access |
| --- | --- |
| Volunteer | Pending delivery tasks and the volunteer’s own assigned deliveries. No inventory or shelter request access. |
| Donor | The donor’s own inventory, shelter requests needed for matching, and deliveries from the donor’s centre. |
| Shelter | The shelter’s own requests and related deliveries. No inventory record access. |
| Admin | Network-wide inventory, requests, deliveries, and role management. |

The API enforces these permissions independently of the UI. Donors receive only their own stock and matching results; shelters receive only their own requests and related deliveries. Delivery responses omit unrelated inventory details. See [docs/SECURITY.md](docs/SECURITY.md) for the access matrix and verification notes.

## Tech stack

- **Frontend:** React, Vite, and AWS Amplify Auth.
- **API:** Node.js Lambda functions behind Amazon API Gateway HTTP API.
- **Authentication:** Amazon Cognito User Pools and JWT authorization.
- **Data:** DynamoDB in AWS; a JSON file store for local demo mode.
- **Infrastructure:** AWS SAM / CloudFormation.
- **Tests:** Node.js built-in test runner.

## Run locally

Requirements: Node.js 22 or newer and npm.

```bash
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The root `.env.example` documents local defaults; demo mode does not require AWS credentials. The local API listens on port `8787`, and Vite proxies `/api` to it.

Local startup uses an isolated `apps/api/data/portfolio-demo.json` store and seeds sample inventory and a shelter request. The identity picker lets you preview the Volunteer, Donor, Shelter, and Admin workspaces. This file is ignored by Git, so local demo records are not published.

Run the checks:

```bash
npm test
npm run build
```

## AWS deployment

The SAM template provisions the HTTP API, Lambda function, DynamoDB tables, Cognito User Pool/client, and role groups.

1. Configure AWS CLI credentials with a dedicated deployment profile.
2. Build and deploy the backend:

   ```bash
   sam build --template-file infrastructure/template.yaml
   sam deploy --guided --template-file .aws-sam/build/template.yaml
   ```

3. Copy the API URL, User Pool ID, and User Pool Client ID from the stack outputs into `apps/web/.env`, using `apps/web/.env.example` as a template.
4. Set `AllowedOrigin` to the exact frontend origin when deploying the stack. For local AWS-backed development, this is commonly `http://localhost:5173`.
5. Start the web app with `npm run dev -w web`. A new account starts as a Volunteer; an Admin can assign Donor or Shelter access from **People**. The user must sign out and back in after a role change.

Do not commit `.env` files, AWS credentials, tokens, or real user data. The current repository does not include a hosted frontend URL; the Vite development server is for local review.

## Project layout

```text
apps/
  api/             API routes, workflow services, repositories, and tests
  web/             React application
infrastructure/    AWS SAM template
docs/              Product and security notes
```

## Security checks

The API test suite covers role-specific reads and writes, cross-account access attempts, request and inventory scoping, delivery response redaction, dashboard scoping, role escalation attempts, and stale-token behavior after an admin-managed role change.

```bash
npm test -w api
npm audit --omit=dev
sam validate --lint --template-file infrastructure/template.yaml
```

Automated API tests use simulated validated Cognito claims. Before presenting a hosted deployment as production-ready, complete live sign-in and workflow checks with separate Cognito accounts for each role, and host the frontend on a stable HTTPS origin.

## Repository

[github.com/Srishanth24/Blanket](https://github.com/Srishanth24/Blanket)
