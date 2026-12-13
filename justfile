# Install what the tests need. Safe to run twice.
setup:
    npm ci

# Check the types and run every test. It works in a fresh checkout, since it sets up first.
test: setup
    npm run typecheck
    npm test
