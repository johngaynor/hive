# Install what the tests need, and run none of the packages' own scripts, so that a bad update of one runs no code here. Safe to run twice.
setup:
    npm ci --ignore-scripts

# Check the types and run every test, or those of the areas you name, such as card/run for test/card/run.test.ts. It works in a fresh checkout, since it sets up first.
test *areas: setup
    npm run typecheck
    npm test -- {{areas}}

# Show your cards in Herdr: link the hive panel and its layout, hive-v3, into its folder, and remove the links to the layouts before it, hive and hive-v2.
herdr home=(home_directory() / ".config/herdr-app"):
    ln -sfn "{{justfile_directory()}}/herdr/mods/hive" "{{home}}/mods/hive"
    ln -sfn "{{justfile_directory()}}/herdr/layouts/hive-v3.json" "{{home}}/layouts/hive-v3.json"
    rm -f "{{home}}/layouts/hive.json"
    rm -f "{{home}}/layouts/hive-v2.json"
