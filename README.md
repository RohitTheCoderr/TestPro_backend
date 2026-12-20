# TestPro Backend

TestPro Backend is an Express.js and MongoDB API for a mock-test and government-exam preparation platform. It provides category and exam browsing, test administration, protected test attempts and results, JWT authentication, email OTP verification, password resets, and Cloudinary-hosted question images.

## Table of Contents

- [Project Overview](#project-overview)
- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [Architecture Overview](#architecture-overview)
- [Project Folder Structure](#project-folder-structure)
- [Prerequisites](#prerequisites)
- [Installation and Setup](#installation-and-setup)
- [Environment Variables](#environment-variables)
- [Database Configuration](#database-configuration)
- [Running the Project Locally](#running-the-project-locally)
- [Available NPM Scripts](#available-npm-scripts)
- [API Documentation](#api-documentation)
- [Authentication and Authorization](#authentication-and-authorization)
- [OTP and Email Verification](#otp-and-email-verification)
- [File Upload and Cloudinary](#file-upload-and-cloudinary)
- [Error Handling](#error-handling)
- [Deployment Guide](#deployment-guide)
- [Production Configuration](#production-configuration)
- [Security Considerations](#security-considerations)
- [Troubleshooting](#troubleshooting)
- [Known Implementation Notes](#known-implementation-notes)
- [Future Improvements](#future-improvements)
- [Author and Credits](#author-and-credits)

## Project Overview

The API is organized around six active domain areas:

1. **Authentication:** registration, login, email OTP, and password reset.
2. **Categories:** public category lists and admin category management.
3. **Exams:** public exam discovery and admin exam management.
4. **Tests:** public test discovery, protected test attempts, and admin test management.
5. **Results:** protected attempt history, detailed result review, and result deletion.
6. **Question media:** admin upload of question images to Cloudinary.

The server starts on `PORT` or port `5000`, mounts all application routes below `/api`, and connects to MongoDB during startup. MongoDB connection failures intentionally terminate the Node process.

## Key Features

- Email-based registration and login.
- Password hashing with bcrypt and an additional configured password secret.
- JWT issuance and Bearer-token verification.
- Admin role enforcement for `/api/admin/*`.
- 6-digit email OTP generation, 10-minute expiry, and MongoDB-backed OTP storage.
- Category and exam filtering by status.
- Free and paid test metadata.
- Nested subject and question data.
- Test submission, automatic score calculation, and negative-mark-aware result reporting.
- Per-user attempt history and result deletion.
- Cloudinary image upload for individual test questions.
- CORS allowlisting for the deployed frontend and local ports.

## Technology Stack

| Area | Technology |
|---|---|
| Runtime | Node.js |
| Server | Express 5 |
| Database | MongoDB with Mongoose 8 |
| Authentication | JSON Web Tokens (`jsonwebtoken`) |
| Password security | bcrypt |
| Email | Nodemailer |
| Mobile/WhatsApp OTP SDK | OTPLess Node.js SDK |
| File upload | Multer and `multer-storage-cloudinary` |
| Media storage | Cloudinary |
| Configuration | dotenv |
| Security middleware package | Helmet is installed but not currently mounted |
| CORS | cors |

Razorpay is listed as a dependency, but no payment route or Razorpay integration is implemented in the source.

## Architecture Overview

```mermaid
flowchart LR
    Client[Web or API Client] --> CORS[CORS Allowlist]
    CORS --> JSON[Express JSON Parser]
    JSON --> API[/api Router]

    API --> Auth[/api/user/auth]
    API --> PublicCategory[/api/category]
    API --> Tests[/api/user/tests]
    API --> Admin[/api/admin]

    Auth --> AuthMiddleware[OTP or JWT Middleware]
    Tests --> JWT[Bearer JWT Middleware]
    Admin --> AdminCheck[JWT plus Admin Role]

    AuthMiddleware --> AuthController[Auth Controllers]
    JWT --> TestController[Test Controller]
    AdminCheck --> AdminController[Admin Controllers]
    PublicCategory --> CategoryController[Category and Exam Controllers]

    AuthController --> MongoDB[(MongoDB)]
    TestController --> MongoDB
    AdminController --> MongoDB
    CategoryController --> MongoDB

    AuthController --> SMTP[Nodemailer / SMTP]
    AuthMiddleware --> OTPLess[OTPLess SDK]
    AdminController --> Cloudinary[Cloudinary]
```

### Request lifecycle

1. Express receives the request.
2. CORS validates the origin against the allowlist.
3. `express.json()` parses JSON request bodies.
4. `/api` routes dispatch to a domain router.
5. Route middleware performs OTP, JWT, or admin authorization checks where configured.
6. Controllers validate input, interact with Mongoose models, and produce JSON responses.
7. External operations, if needed, call Nodemailer, OTPLess, or Cloudinary.

## Project Folder Structure

```text
TestPro_backend/
|-- server.js                       # Application entry point
|-- package.json                    # Dependencies and NPM scripts
|-- package-lock.json               # Locked npm dependency graph
|-- .env                           # Local environment configuration (not committed)
|-- .gitignore
|-- config/
|   |-- db.js                       # MongoDB connection and user index sync
|   `-- cloudinaryConfig.js         # Cloudinary and Multer configuration
|-- controllers/
|   |-- authController/
|   |   `-- index.js
|   `-- questionController/
|       |-- categorycontroller.js
|       |-- examcontroller.js
|       `-- testController.js
|-- library/
|   |-- bcrypt/
|   |   `-- index.js
|   |-- emailOTP/
|   |   `-- index.js
|   |-- jwt/
|   |   `-- index.js
|   `-- otpLess/
|       `-- index.js
|-- middleware/
|   |-- jwtmiddleware/
|   |   `-- index.js
|   `-- otpmiddleware/
|       `-- index.js
|-- models/
|   |-- User.js
|   |-- AttemptSchema.js
|   |-- otpModel.js
|   `-- examModel/
|       |-- categorymodel.js
|       |-- Exammodel.js
|       `-- textModel.js
`-- routes/
    |-- mainRoute.js
    |-- adminRoute/
    |   `-- index.js
    |-- examRoute/
    |   |-- categoryRoutes/
    |   |   `-- index.js
    |   `-- examRoute/
    |       `-- index.js
    `-- userRoute/
        |-- index.js
        |-- authRoutes/
        |   `-- index.js
        |-- testRoutes/
        |   `-- index.js
        |-- packageRoutes/
        |   `-- index.js  (no mounted routes)
        |-- paymentRoutes/
        |   `-- index.js  (no mounted routes)
        `-- resultRoutes/
            `-- index.js  (no mounted routes)
```

## Prerequisites

- Node.js 18 or later recommended.
- npm.
- A MongoDB deployment or MongoDB Atlas cluster.
- A Gmail account or other SMTP service configured for Nodemailer, for email OTP.
- An optional Cloudinary account for question-image uploads.
- An optional OTPLess account for the mobile/WhatsApp OTP library.

## Installation and Setup

### Windows PowerShell

```powershell
cd D:\TestPro_Project\TestPro_backend
npm install
# Create .env manually using the template in Environment Variables.
npm run dev
```

`.env.example` does not currently exist in the project. Create `.env` manually from the template below; do not commit it.

### macOS/Linux

```bash
cd TestPro_Project/TestPro_backend
npm install
# Create .env manually using the template in Environment Variables.
npm run dev
```

The server is available at `http://localhost:5000` unless `PORT` is changed.

## Environment Variables

| Variable | Description | Required |
|---|---|---|
| `PORT` | HTTP listen port; defaults to `5000`. | No |
| `MONGO_URI` | MongoDB connection URI. | Yes |
| `DB_NAME` | MongoDB database name passed to Mongoose. | Yes |
| `JWT_SECRET` | Secret used to sign and verify JWTs. | Yes |
| `JWT_EXPIRES_IN` | JWT lifetime accepted by `jsonwebtoken`, for example `7d` or `1h`. | Yes |
| `PASSWORD_SECRET_KEY` | Additional secret appended before bcrypt hashing. | Yes |
| `ADMIN_EMAILS` | Comma-separated email addresses assigned the `admin` role during registration/password reset. | Conditional |
| `ADMIN_PHONES` | Comma-separated phone suffixes assigned the `admin` role; the implementation currently prefixes values with `+91`. | Conditional |
| `EMAIL_USERNAME` | Nodemailer authentication username. | Email OTP |
| `EMAIL_APP_PASS` | Nodemailer authentication password or app password. | Email OTP |
| `EMAIL_HOST` | SMTP host used by Nodemailer. | Email OTP |
| `EMAIL_PORT` | SMTP port; the source converts this value to a number. | Email OTP |
| `CLOUDINARY_NAME` | Cloudinary cloud name. | Image upload |
| `CLOUDINARY_KEY` | Cloudinary API key. | Image upload |
| `CLOUDINARY_SECRET` | Cloudinary API secret. | Image upload |
| `OTPLESS_CLIENT_ID` | OTPLess client ID. | Mobile OTP, currently not active for normal email/mobile auth |
| `OTPLESS_CLIENT_SECRET` | OTPLess client secret. | Mobile OTP, currently not active for normal email/mobile auth |
| `OTPLESS_EXPIRY_TIME` | OTPLess OTP expiry value in OTP SDK units. | Mobile OTP |
| `OTPLESS_LENGTH` | OTPLess OTP length. | Mobile OTP |

### Safe `.env.example`

```dotenv
PORT=5000

MONGO_URI=mongodb://127.0.0.1:27017/testpro
DB_NAME=testpro

JWT_SECRET=replace_with_a_long_random_secret
JWT_EXPIRES_IN=7d
PASSWORD_SECRET_KEY=replace_with_a_long_random_password_secret

ADMIN_EMAILS=admin1@example.com,admin2@example.com
ADMIN_PHONES=9999999999,8888888888

EMAIL_USERNAME=your-email@example.com
EMAIL_APP_PASS=replace_with_an_app_password
EMAIL_HOST=smtp.example.com
EMAIL_PORT=587

CLOUDINARY_NAME=your_cloud_name
CLOUDINARY_KEY=your_cloudinary_api_key
CLOUDINARY_SECRET=your_cloudinary_api_secret

OTPLESS_CLIENT_ID=your_otpless_client_id
OTPLESS_CLIENT_SECRET=your_otpless_client_secret
OTPLESS_EXPIRY_TIME=600
OTPLESS_LENGTH=6
```

## Database Configuration

MongoDB is opened with:

```js
mongoose.connect(process.env.MONGO_URI, {
  dbName: process.env.DB_NAME,
});
```

After connecting, the application calls `userModel.syncIndexes()`. The process exits if the connection fails.

### Mongoose models

| Model | Collection purpose | Important fields |
|---|---|---|
| `User` | Accounts and roles | `name`, unique sparse `email`, unique sparse `mobile`, hashed `password`, `role`, `unlockedPackages` |
| `OTP` | Temporary email OTP records | `email`, `mailOtp`, `expiresAt`; TTL deletion uses 1-second TTL index |
| `Category` | Exam categories | `name`, `slug`, `categoryDetails`, `status` |
| `Exam` | Exams within categories | `categoryID`, `name`, `slug`, `examDetails`, `status` |
| `Test` | Tests and nested questions | `examID`, `title`, `test_type`, `type`, `duration`, `price`, `subjects`, `status` |
| `Attempt` | Submitted test attempts | `userId`, `testID`, `answers`, `score`, `submittedAt` |

Test questions contain `question`, `options`, numeric `answer` index, `details`, `image`, and `isImage`. Subject objects contain `name` and `questions`.

## Running the Project Locally

Development mode, with nodemon:

```bash
npm run dev
```

Production-style mode:

```bash
npm start
```

Verify the process:

```bash
curl http://localhost:5000/api/user/auth/hello
```

Expected response:

```json
{
  "message": "Hello user welcome to testPro "
}
```

## Available NPM Scripts

| Command | Script | Behavior |
|---|---|---|
| `npm start` | `node server.js` | Starts the server once. |
| `npm run dev` | `nodemon server.js` | Starts and restarts the server during file changes. |
| `npm test` | `echo "Error: no test specified" && exit 1` | Placeholder; no test suite is configured. |

## API Documentation

All routes use JSON unless explicitly identified as `multipart/form-data`.

### Authentication

Base path: `/api/user/auth`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/user/auth/hello` | Health-style test response. | None |
| POST | `/api/user/auth/send_opt` | Generate an email OTP for a new account. | None |
| POST | `/api/user/auth/forget_password` | Generate an email OTP for an existing account. | None |
| POST | `/api/user/auth/register` | Verify OTP and register a student or environment-listed admin. | OTP verification in request |
| POST | `/api/user/auth/reset_password` | Verify OTP and replace a password. | OTP verification in request |
| POST | `/api/user/auth/login` | Verify credentials and receive a JWT. | None |

#### Send registration OTP

`POST /api/user/auth/send_opt`

```json
{
  "email": "student@example.com"
}
```

The endpoint rejects mobile requests and also rejects an email already found in MongoDB.

Success (`201`):

```json
{
  "success": true,
  "message": "OTP sent successfully",
  "data": {
    "otpID": false
  }
}
```

`otpID` is `false` for email OTP because the OTP is stored in MongoDB instead.

#### Send password-reset OTP

`POST /api/user/auth/forget_password`

```json
{
  "email": "student@example.com"
}
```

The account must already exist. Success uses the same `201` response shape as registration OTP generation.

#### Register

`POST /api/user/auth/register`

```json
{
  "name": "Student Name",
  "email": "student@example.com",
  "otp": "123456",
  "password": "replace_with_password"
}
```

Success is returned with HTTP `202`:

```json
{
  "success": true,
  "message": "Token generated successfully",
  "data": {
    "token": "<JWT>",
    "user": {
      "name": "Student Name",
      "email": "student@example.com",
      "role": "student",
      "unlockedPackages": [],
      "userId": "<MongoDB ObjectId>"
    }
  }
}
```

#### Reset password

`POST /api/user/auth/reset_password`

```json
{
  "email": "student@example.com",
  "otp": "123456",
  "password": "replace_with_new_password",
  "name": "Optional Name"
}
```

Success returns the same JWT and user shape as registration.

#### Login

`POST /api/user/auth/login`

```json
{
  "email": "student@example.com",
  "password": "replace_with_password"
}
```

Success (`202`) returns `data.token` and `data.user`. Common failures are `404` for an unknown user and `400` for an invalid password.

### Public categories

Base path: `/api/category`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/category` | List categories whose `status` is `true`. | None |
| GET | `/api/category/:categoryID/exams` | List active exams for a category. Use `all` as `categoryID` for all active exams. | None |

Success shape:

```json
{
  "success": true,
  "data": {
    "category": {},
    "exams": []
  }
}
```

For `categoryID=all`, `category` is `null`.

### Public tests

Base path: `/api/user/tests`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/user/tests/:examID` | List active tests belonging to an exam. | None |
| GET | `/api/user/tests/:examID/:testID` | Get one test without question answers. | Bearer JWT |
| POST | `/api/user/tests/submit-test` | Submit answers and create an attempt. | Bearer JWT |

#### List tests

Success response:

```json
{
  "success": true,
  "message": "tests details send successfuly",
  "tests": []
}
```

#### Get test

Header:

```http
Authorization: Bearer <JWT>
```

The returned test excludes `subjects.questions.answer`.

#### Submit test

```json
{
  "testID": "<Test ObjectId>",
  "answers": [
    {
      "subjectId": "<Subject ObjectId>",
      "questionId": "<Question ObjectId>",
      "selectedOptionIndex": 1
    }
  ]
}
```

Success (`200`):

```json
{
  "success": true,
  "message": "Test submitted successfully",
  "score": 5
}
```

The score counts correct options only; this submission controller does not apply negative marking. Subject-wise result reporting later reads exam negative marking.

### Test attempts and results

Base path: `/api/user/tests`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/user/tests/testsresult` | List all attempts for the authenticated user. | Bearer JWT |
| GET | `/api/user/tests/testsresult/:attemptID` | Return detailed answers and subject statistics for one attempt. | Bearer JWT |
| DELETE | `/api/user/tests/testsresult/:attemptID` | Delete one attempt belonging to the authenticated user. | Bearer JWT |

`GET /testsresult` success shape:

```json
{
  "success": true,
  "message": "All test results fetched successfully",
  "data": []
}
```

Each item contains `attemptID`, `testID`, exam name, test title, `totalScore`, `negativeMark`, `submittedAt`, and `subjectWiseResult`.

Each subject result contains `subjectID`, `subjectName`, `totalQuestions`, `attempted`, `correct`, `wrong`, `marksGained`, `accuracy`, and `percentage`.

Delete success (`200`):

```json
{
  "success": true,
  "message": "Test result deleted successfully"
}
```

### Admin categories

Base path: `/api/admin`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| POST | `/api/admin/category/create` | Create a category. | Bearer JWT + admin |
| PATCH | `/api/admin/category/update` | Update a category. | Bearer JWT + admin |
| GET | `/api/admin/category/list` | List categories, optionally filtered by `status`. | Bearer JWT + admin |
| GET | `/api/admin/category/:categoryID` | Get one category. | Bearer JWT + admin |

Create body:

```json
{
  "name": "SSC",
  "slug": "ssc",
  "categoryDetails": {
    "details": "Staff Selection Commission",
    "otherdetails": ""
  },
  "status": true
}
```

List query parameter:

| Parameter | Values | Required |
|---|---|---|
| `status` | `true` or `false` | No |

Update body:

```json
{
  "categoryID": "<Category ObjectId>",
  "name": "Updated name",
  "slug": "updated-slug",
  "categoryDetails": {
    "details": "",
    "otherdetails": ""
  },
  "status": true
}
```

### Admin exams

Base path: `/api/admin`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/admin/:categoryID/exams/list` | List exams for a category, including inactive exams. | Bearer JWT + admin |
| GET | `/api/admin/exam/:examID` | Get one exam. | Bearer JWT + admin |
| POST | `/api/admin/exam/create` | Create an exam under a category. | Bearer JWT + admin |
| PATCH | `/api/admin/exam/update` | Update an exam. | Bearer JWT + admin |

Create body:

```json
{
  "categoryID": "<Category ObjectId>",
  "name": "CGL",
  "slug": "cgl",
  "examDetails": {
    "details": [],
    "negativeMark": 0.25,
    "permark": 1,
    "totalQuestion": 100,
    "totalmarks": 100,
    "otherdetails": ""
  }
}
```

Update body:

```json
{
  "ExamID": "<Exam ObjectId>",
  "name": "CGL",
  "slug": "cgl",
  "examDetails": {
    "details": [],
    "negativeMark": 0.25,
    "permark": 1,
    "totalQuestion": 100,
    "totalmarks": 100,
    "otherdetails": ""
  },
  "status": true
}
```

### Admin tests

Base path: `/api/admin`

| Method | Endpoint | Description | Authentication |
|---|---|---|---|
| GET | `/api/admin/test/list/:examID` | List every test for an exam, including inactive tests. | Bearer JWT + admin |
| POST | `/api/admin/test/create` | Create one test or an array of tests. | Bearer JWT + admin |
| GET | `/api/admin/test/:testID` | Get a test plus its category ID. | Bearer JWT + admin |
| PATCH | `/api/admin/test/:testID` | Update a test. | Bearer JWT + admin |
| PATCH | `/api/admin/test/:testID/subjects/:subjectID/questions/:questionID/image` | Upload or replace a question image. | Bearer JWT + admin |

Single-test create body:

```json
{
  "examID": "<Exam ObjectId>",
  "title": "Mock Test 1",
  "test_type": "mock",
  "type": "free",
  "duration": 60,
  "price": 0,
  "subjects": [
    {
      "name": "Quantitative Aptitude",
      "questions": [
        {
          "question": "What is 2 + 2?",
          "options": ["2", "3", "4", "5"],
          "answer": 2,
          "details": "2 plus 2 is 4.",
          "isImage": false
        }
      ]
    }
  ]
}
```

The create endpoint also accepts an array of test objects and uses `insertMany`. Each array item must provide `examID`, `testID`, and a non-empty `subjects` array. `testID` is not an explicitly defined Test schema field.

Update body:

```json
{
  "examID": "<Exam ObjectId>",
  "title": "Updated Mock Test",
  "test_type": "mock",
  "type": "paid",
  "duration": 90,
  "price": 99,
  "status": true,
  "subjects": []
}
```

`subjects` must be a non-empty array.

Question-image upload:

```http
PATCH /api/admin/test/<testID>/subjects/<subjectID>/questions/<questionID>/image
Authorization: Bearer <JWT>
Content-Type: multipart/form-data

image=<image-file>
```

Cloudinary accepts `jpg`, `png`, and `jpeg`. Success:

```json
{
  "success": true,
  "message": "Question image updated successfully",
  "question": {}
}
```

## Authentication and Authorization

After successful login or OTP registration/reset, the server creates a JWT containing:

```json
{
  "userId": "<MongoDB ObjectId>"
}
```

The JWT is signed with `JWT_SECRET` and expires according to `JWT_EXPIRES_IN`.

Send it as:

```http
Authorization: Bearer <JWT>
```

Protected user routes call `verifyJwtToken`, which loads `req.userId` from the token. Admin routes call `verifyAdmin`, which verifies the JWT and checks `user.role === "admin"`. Passwords are hashed with bcrypt plus `PASSWORD_SECRET_KEY`; plaintext passwords are never stored.

Admin assignment occurs during registration or password reset if the email or phone matches `ADMIN_EMAILS` or `ADMIN_PHONES`.

## OTP and Email Verification

The implemented primary OTP flow uses email:

1. `POST /send_opt` or `/forget_password` validates the request through `isUserExits`.
2. `generateOtpmiddleware` creates a random six-digit integer.
3. Nodemailer sends the OTP as email.
4. The OTP and a 10-minute expiry are stored or updated in the `OTP` collection.
5. `POST /register` or `/reset_password` passes the body to `otpVerification`.
6. The middleware checks presence, expiry, and exact string equality.
7. A valid OTP is deleted before the registration/password controller continues.

The OTP library also contains OTPLess mobile/WhatsApp functions, but current account middleware explicitly rejects `mobile` and registration/reset/login reject mobile registration. Therefore, mobile OTP should be treated as an implemented SDK utility with no verified active mobile-auth route flow in the current code.

## File Upload and Cloudinary

`PATCH /api/admin/test/:testID/subjects/:subjectID/questions/:questionID/image` uses Multer with Cloudinary storage. Uploads are placed in the `test_images` folder and constrained to `jpg`, `png`, and `jpeg`.

Cloudinary configuration reads `CLOUDINARY_NAME`, `CLOUDINARY_KEY`, and `CLOUDINARY_SECRET`. On success, `req.file.path` is stored in `question.image`.

## Error Handling

There is no project-wide custom error-handling middleware or validation library.

- Controllers generally return explicit JSON `{ success, message, data/test/tests }` bodies.
- `500` responses are used for database and unexpected server failures.
- Invalid ObjectIds can produce controller-specific `400` or `500` responses.
- `401` is used for missing authentication or required IDs.
- `403` is used when an authenticated user is not an admin.
- `404` is used for missing accounts, categories, exams, tests, and attempts.

Example:

```json
{
  "success": false,
  "message": "Category not found"
}
```

OTP errors include `400` for invalid/missing OTP and `410` for expired OTP.

## Deployment Guide

1. Provision MongoDB and create a database.
2. Provision a production Node.js host.
3. Set all required environment variables in the host configuration.
4. Install dependencies with `npm install --omit=dev`.
5. Start with `npm start`.
6. Configure the frontend origin in `server.js` if it differs from the existing allowlist.
7. Terminate HTTPS at the host/load balancer or configure the platform for HTTPS.
8. Verify `/api/user/auth/hello`.

The repository does not include a Dockerfile, CI/CD workflow, process-manager configuration, or platform-specific deployment file.

## Production Configuration

- Set `NODE_ENV=production` on the host even though the source does not branch on it.
- Use a strong random `JWT_SECRET`.
- Use a strong, independently managed `PASSWORD_SECRET_KEY`.
- Use a MongoDB Atlas or restricted-network production database.
- Use real SMTP credentials or a dedicated transactional email provider.
- Configure Cloudinary credentials for persistent image storage.
- Update CORS origins to match the actual frontend domain.
- Restrict database and platform credentials to the minimum required scope.
- Use a service manager or managed platform restart policy.
- Add centralized logging and monitoring.
- Run the server behind HTTPS.

## Security Considerations

- Keep `.env`, JWT secrets, database credentials, SMTP passwords, and Cloudinary credentials out of source control.
- The repository's `.gitignore` ignores `.env*` files.
- Use HTTPS in production.
- Rotate secrets after any credential exposure.
- Do not log OTP values or JWTs.
- Validate MongoDB ObjectIds and request bodies at every new boundary.
- Review the admin-list environment variables carefully before deployment.
- Helmet is installed but not mounted; production still requires explicit security-header configuration.
- CORS is origin allowlisted, but additional CSRF protections may be needed if browser cookie authentication is introduced.
- JWT verification currently reports some failures as HTTP `500` because invalid-token handling is not differentiated from server failures.
- Email OTPs are six-digit values and should be rate-limited before production use.

## Troubleshooting

### Server cannot connect to MongoDB

- Confirm `MONGO_URI` and `DB_NAME`.
- Confirm network access, database credentials, and Atlas IP allowlisting.
- Review startup output; connection failure exits the process.

### JWT_SECRET or JWT_EXPIRES_IN missing

The login and registration middleware throw an environment error. Set both variables.

### Password hashing fails

Set `PASSWORD_SECRET_KEY`. It must remain stable; changing it prevents existing password hashes from matching.

### OTP email is not sent

- Set `EMAIL_USERNAME`, `EMAIL_APP_PASS`, `EMAIL_HOST`, and `EMAIL_PORT`.
- For Gmail, use an app password if account security requires it.
- Confirm that SMTP networking is allowed from the server.

### Cloudinary upload fails

- Set `CLOUDINARY_NAME`, `CLOUDINARY_KEY`, and `CLOUDINARY_SECRET`.
- Confirm the field name is exactly `image`.
- Confirm the file is `jpg`, `png`, or `jpeg`.

### CORS request is blocked

The server explicitly allows:

- `https://testpro-exams.vercel.app`
- `http://localhost:3000`
- `http://localhost:3001`

Any other origin must be added to `allowedOrigins` in `server.js`.

### Mobile OTP is not working

Mobile values are intentionally rejected by the current account-existence/register/reset/login logic. The OTPLess functions exist but the active routes currently support email OTP for account operations.

## Known Implementation Notes

- The public test route file is mounted as `/api/user/tests`; test endpoints are nested below that prefix.
- Package, payment, and result route files exist but are empty and not mounted.
- Razorpay is installed but has no implemented route or controller.
- The exam route export in `routes/examRoute/examRoute/index.js` contains no active routes.
- Category and exam update endpoints identify records through request bodies (`categoryID` or `ExamID`) rather than URL parameters.
- The `Exam` schema declares `status` twice; Mongoose stores one status field.
- The OTP collection has a TTL index on `expiresAt`, while the application also performs explicit expiry deletion.
- `submitTest` calculates only correct-option score. Negative marking is applied in subject-wise result reporting.
- `AttemptSchema` defines `submittedAt`, but the submit controller creates `submitedAt` (a misspelled, non-schema field). Result code reads `submittedAt`, so submitted timestamps may not appear there unless Mongoose strict mode behavior or future schema changes differ.
- Admin token verification can return `403` for valid non-admin users.
- The server does not mount Helmet or a global Express error handler.

## Future Improvements

Appropriate next improvements, based on the current implementation gaps, are:

- Add an automated test suite.
- Add shared request validation and ObjectId validation.
- Add a global error-handling middleware.
- Mount Helmet and configure CSP/security headers.
- Add OTP and login rate limiting.
- Restore and implement package/payment functionality if required.
- Clarify and consistently expose attempt timestamps.
- Apply a unified negative-marking policy during submission and result review.
- Replace typo-based route spellings such as `send_opt` if backward compatibility allows.
- Add API documentation tooling such as Swagger/OpenAPI.

## Author and Credits

**Author:** Project author information is not specified in `package.json` or the source.

**License:** ISC (declared in `package.json`)

TestPro Backend is built with Express, Mongoose, MongoDB, JWT, bcrypt, Nodemailer, Cloudinary, and the OTPLess SDK.
