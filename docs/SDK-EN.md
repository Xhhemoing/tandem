# Tandem app SDK

Build a small app, test its buttons, and distribute a single JSON file. Tandem renders the controls and stores each installation in one local project. The developer tools run with Node.js 24 or newer, without an account, IDE, model or npm dependencies.

[Download Release Desk](https://xhhemoing.github.io/tandem/release-desk.tandem.json) · [Offline example](release-desk.tandem.json) · [Chinese SDK guide](SDK.md)

## Install a real app

1. Save the [Release Desk JSON](release-desk.tandem.json) to disk. If your browser displays JSON, use **Save as**. In Tandem select **Project plugins → Import plugin** (项目插件 → 导入插件). Select the file and choose **Preview plugin**.
2. Inspect **Review app source** and try **Pass** on the installer check. Preview edits are temporary. Click **Install in this project**. Leave permissions unchecked for local use.
3. In **New check**, enter `Confirm the rollback owner` and click **Add check**. Mark the first item **Pass**. You should see one passed check out of four. Use **Reopen** to reverse a decision or **Undo last action** to restore the last saved state.
4. To share a report, use **Manage plugin**, enable **Allow manual app handoff**, and save permissions. Install **Preview handoff log** from **App workshop**, granting it the same permission. Return to Release Desk, choose **Send to app**, and review the recipient and report before **Confirm handoff**. Only outstanding checks and the progress count go into this example's report. The receiving app stores an independent copy.
5. To try a second version, choose **Manage plugin → Edit new version**. Change the title and preview it. Updating clears grants and the pinned shortcut. A compatible state is carried forward. Use **Roll back → Confirm rollback** to restore the previous code and its pre-upgrade data. Changes made after the upgrade are discarded. Grant permissions again as needed.

The example holds up to 12 checks. Passing a check only records your choice. Release Desk cannot inspect your installer, publish a build, or run an external command.

## Start a project

Run these commands in the root of a Tandem source distribution. A Windows portable installation can use `.\runtime\node.exe` in place of `node`. Use an empty destination name for each new project.

```sh
node sdk.mjs init ./release-desk
node sdk.mjs check ./release-desk
node sdk.mjs test ./release-desk
node sdk.mjs pack ./release-desk
node sdk.mjs check ./release-desk/dist/release-desk.tandem.json
node sdk.mjs test ./release-desk/dist/release-desk.tandem.json ./release-desk/tests.json
```

The starter includes `app.tandem` and `tests.json`. The unmodified starter builds the same package as the offline example. To give your own app a different ID, run `node sdk.mjs init ./my-app my-review-tool`, then edit both files. For an independent tool directory, keep `sdk.mjs`, `sdk-example.mjs`, `web/sdk.js`, and the root `package.json` in their original relative locations.

| Command | What happens |
| --- | --- |
| `init DIR [id]` | Creates a new directory with the English example and its three test cases. |
| `check PATH [sha256]` | Validates a project directory, SDK source or package, builds its initial view and report, and prints the ID, version, requested permissions and SHA-256. The optional digest must match the exact input bytes. For a directory the input is its source file. |
| `test PATH [tests.json]` | Runs data-only test cases from a fresh initial state each time. The tests path defaults to the project's `tests.json`. Supply it explicitly for a single package. |
| `pack DIR [file]` | Requires passing tests. Writes `DIR/dist/ID.tandem.json` or the requested new file. To rebuild, choose another output name. |
| `publish DIR NEW_DIR` | Runs the tests and prepares a new local distribution directory containing the app and `SHA256SUMS.txt`. You control where to upload it. |
| `unpack FILE NEW_DIR` | Restores editable source from a package and records an initial report snapshot. Check that snapshot and add independent action tests before distributing a fork. |

The CLI returns a nonzero exit status on invalid input, failing cases or output collisions. It only reads the app definition and specified test data. No project hooks, dependencies or installation scripts are run.

## Package contract

A package is one UTF-8 JSON object. The reserved format is `tandem-sdk-1`. The workbench can import the same object directly, including exports from the earlier SDK. Unknown top-level properties are rejected.

| Property | Meaning |
| --- | --- |
| `format` | The string `tandem-sdk-1`. |
| `id` | A stable identifier of 1–48 characters starting with a lowercase ASCII letter. Continue with lowercase letters, digits, hyphens or underscores. Avoid prototype names. |
| `title` | Single-line title, 1–60 characters. |
| `version` | Integer from 1 to 99999999. Increase it to replace an existing installation with the same ID. |
| `description` | Optional single-line explanation, up to 240 characters. |
| `permissions` | Optional array of distinct names from `material`, `draft`, `transfer`. Omission requests no permissions. |
| `code` | A string containing the bounded SDK program, up to 24000 UTF-16 code units. |

In `app.tandem`, put the metadata on the first line after `// tandem-sdk-1 `. Omit `format` and `code` there. The remaining lines are the program. You can paste the following into **Import plugin**, or ask an agent to return one fenced `tandem-sdk` block.

```tandem-sdk
// tandem-sdk-1 {"id":"review-count","version":1,"title":"Review count","permissions":["draft"]}
function init(){return {total:0};}
function view(s){
  return stack(metric("Reviewed",s.total),button("count","Mark reviewed"));
}
function update(s,e){
  if(e.id==="count"){return {total:s.total+1};}
  return s;
}
function report(s){return "Reviewed: "+s.total;}
```

Your program defines four functions that Tandem calls.

| Function | Contract |
| --- | --- |
| `init()` | Return a plain data object containing initial state. Defaults and program text go into every package. |
| `view(s)` | Return one root component for the saved state. The host only accepts SDK components. |
| `update(s,e)` | Return a new data object. A button supplies `e.id`, `e.value` and `e.fields` containing all visible inputs. An approved handoff supplies `e.id === "receive"`, the text in `e.value`, and empty fields. Handle that event before reading form fields. |
| `report(s)` | Return up to 4800 characters of plain text for the user to review. Explicitly choose which details are included. |

### Language and components

Use named functions, local `let` bindings, reassignment of variables, `return`, braced `if` and `else`, and `for (const item of items)`. End assignments and returns with a semicolon. Values include double-quoted strings, numbers, booleans, arrays, and objects with explicit unquoted keys. Read properties with dot notation. Arrays and strings have `.length`. Build new arrays and objects to change state.

Available operators include `+`, `-`, `*`, `/`, `%`, `===`, `!==`, numeric comparisons, `!`, `&&`, `||` and the conditional operator. Helpers are `append(list,item)`, `trim(text)`, `contains(text,part)`, `lower(text)`, `clip(text,length)`, `split(text,separator)`, `decimal(text)` and `round(number)`. The interpreter excludes imports, global objects, property writes, dynamic indexing, arbitrary method calls, raw HTML and network access.

- Group components with `stack(...)`, `row(...)` or `box(...)`. Groups also accept one-dimensional arrays of components.
- Use `heading(text)`, `badge(text)`, `text(text)`, `metric(label,value)` or `meter(label,value,total)` for output. A meter requires a positive total.
- `entry(key,label)` accepts one line of up to 1000 characters. Each key must be unique within the view. `button(id,label,value)` has an optional string or numeric value. Give repeated buttons stable values so the app can identify each record.
- Inputs are temporary until a button stores them. The workbench reconstructs the current view, checks the selected button and validates inputs. A stale revision, disabled app, invalid output or unchanged state leaves the last saved version intact.

The runtime caps the program at 3200 tokens and 24 functions. It limits each list to 200 entries, serialized state to 24000 characters, and a view to 240 components, 12 inputs and 10 levels of nesting. Instruction and memory budgets can stop a large calculation earlier. The interpreter runs inside the workbench process. This provides a restricted programming language without OS-level isolation.

## Test the counter

Replace the starter's source with the counter above and replace `tests.json` with the following array.

```json
[
  {"name":"Starts empty","steps":[],"report":"Reviewed: 0"},
  {"name":"Counts two reviews","steps":[
    {"action":"count","fields":{}},
    {"action":"count","fields":{}}
  ],"report":"Reviewed: 2"}
]
```

Provide 1–50 cases, each with a name, up to 40 ordered steps, and the exact expected report. Every case starts from `init()`. A click must identify one visible action by ID and optional `value`. Include every displayed input in `fields`, even when empty. For a receiving app, a step like `{"receive":"Check the release notes"}` exercises a handoff in isolation. This requires the app to declare `transfer`. Desktop authorization is tested separately.

## Share and update

```sh
node sdk.mjs publish ./release-desk ./public-v1
node sdk.mjs unpack ./public-v1/release-desk.tandem.json ./editable-copy
```

Review the generated JSON before sharing it. It contains the program and defaults, so use fictional data. Current project values, granted permissions, undo state and local test files stay on your machine. Share the package through a channel you control. Provide the expected SHA-256 separately if recipients need to verify the bytes. A matching digest alone does not establish authorship.

The recipient chooses permissions on installation. `draft` prepares a local draft, `material` adds a report to local chat materials, and `transfer` allows manual handoff between two enabled apps with that permission in the same project. Outgoing content requires a separate preview and confirmation. A recipient's copy survives later revocation.

For upgrades, keep the ID, raise the version, rerun the tests, and build a new file. Choose **Manage plugin → Import update**. A successful preview confirms the old state can be rendered, but only you can check what its fields mean. Review any reset warning before updating. Only one prior version is kept for rollback. Removing the app deletes its saved data in this project.
