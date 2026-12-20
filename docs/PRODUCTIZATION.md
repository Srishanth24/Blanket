# Portfolio demo and deployment status

## Local portfolio demo

- `npm run dev` starts the Vite frontend and local API.
- The frontend defaults to demo identity mode; no AWS credentials are required.
- The API uses `apps/api/data/portfolio-demo.json`, seeds sample identities, inventory, and a shelter request, and keeps this data file ignored by Git.
- Use the identity picker to review role-specific pages and actions.

## AWS-backed implementation

The repository also contains an AWS SAM implementation for API Gateway HTTP API, Lambda, DynamoDB, and Cognito. Cognito groups determine application roles, and the API applies role and record ownership checks. Admins can assign Volunteer, Donor, or Shelter roles in the People screen.

The backend has been deployed for development, but the repository does not include a hosted frontend URL. Before presenting the AWS-backed version as production-ready, complete live sign-in and workflow checks with separate Cognito accounts for each role and host the frontend on a stable HTTPS origin.

## Checks

```bash
npm test -w api
npm run build -w web
npm audit --omit=dev
sam validate --lint --template-file infrastructure/template.yaml
```
