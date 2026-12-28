# Engineer access

Open Engineers in the Admin dashboard to add an engineer. Enter the exact employee name and code, plus a password. If you leave User ID empty, the app uses the employee code in lowercase. Check the directory for an existing account before creating a new one.

Select Engineer at sign-in and enter the full name or user ID with the password. User IDs take precedence. If multiple employees share a name, use the unique user ID. The dashboard displays the assigned name and code above both forms. Use the account created by Admin directly. Signing up again creates a separate account with its own code.

Each new engineer can use /signup to choose a user ID and password. MongoDB stores a password hash and an automatically assigned employee code. Sign-up is open to anyone who can reach the app and creates Engineer accounts only. Use the displayed name and employee code when entering records for that person. Existing records are never claimed by name alone.

The environment settings below are for preconfigured accounts, including employees who need access to an existing employee code. Avoid reusing registered IDs or codes. Never share the local demo login between employees.

For one engineer, set these variables in the private .env file and restart the server. Replace all example values.

    ENGINEER_USERID=login-id
    ENGINEER_PASSWORD="replace-with-a-unique-password"
    ENGINEER_NAME="Employee Name"
    ENGINEER_CODE=E001

For several engineers, set ENGINEERS_JSON instead. It replaces the single account, including the demo login. Use a single line of JSON.

    ENGINEERS_JSON='[{"userid":"login-a","password":"replace-first-password","name":"Employee A","employee_code":"E001"},{"userid":"login-b","password":"replace-second-password","name":"Employee B","employee_code":"E002"}]'

Keep employee codes unique and never reassign them. Both name and code must match the stored DCR or voucher exactly, including capitalization. An administrator must verify ownership before correcting incomplete records. A server restart signs users out.

Run node test/engineer-isolation.js with a local MongoDB instance to test access using a temporary test database. Run node test/login-smoke.js against the running single-account development app.