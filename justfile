# Install what the tests need. Safe to run twice.
setup:
    npm ci

# Check the types and run every test. It works in a fresh checkout, since it sets up first.
test: setup
    npm run typecheck
    npm test

# Show your cards in Herdr: link the hive panel and layout into its folder.
herdr home=(home_directory() / ".config/herdr-app"):
    ln -sfn "{{justfile_directory()}}/herdr/mods/hive" "{{home}}/mods/hive"
    ln -sfn "{{justfile_directory()}}/herdr/layouts/hive.json" "{{home}}/layouts/hive.json"
