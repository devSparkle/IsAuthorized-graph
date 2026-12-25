# IsAuthorized Graph

A Visual Studio Code extension that shows [IsAuthorized](https://github.com/devSparkle/IsAuthorized-js) permissions as a graph. The interface comes from [BeeTrees](https://github.com/devSparkle/BeeTrees).

The graph is read-only. It changes when you edit the source, and it never runs your code.

## Usage

- Open a file that contains permissions, and select the graph button in the editor title bar.
- Or right-click a file in the Explorer and select **Open Permission Graph**.
- Double-click a node to go to its source.
- Select the name in a `File` check to open the graph of that permission file (Luau).

| Node | Meaning |
| --- | --- |
| **Any Of** | One child must pass. |
| **All Of** | All children must pass (`RequireAll`). |
| **Not** | Inverts a check (`!`). |
| **Custom Function** | A function in the source makes the decision. |
| **Run-Time Value** | The value only exists when the code runs, so the graph cannot show its contents. |

A comment at the end of a line shows on the node of that line.

### Which permissions the graph finds

| | Luau (`.luau`, `.lua`) | JavaScript and TypeScript |
| --- | --- | --- |
| Value of the file | `return {...}` | `export default [...]`, `module.exports = [...]` |
| Variables and properties | Names that end in `Permission` or `Permissions` | The same names, and the type `Permissions` |
| Function arguments | `IsAuthorized`, `GetAuthorizationChangedSignal`, `GetUnlockPath` | `isAuthorized`, `@IsAuthorized`, and the function that the `isauthorized` package makes |

The graph follows variables in the same file. It does not follow variables from other files.

### Settings

| Setting | Default | Description |
| --- | --- | --- |
| `isauthorizedGraph.functionNames` | `[]` | More functions that get a permission as their first argument, for example `CanAccess`. |
| `isauthorizedGraph.openSourceBeside` | `true` | Open the source next to the graph. |
| `isauthorizedGraph.mouseWheel` | `pan` | `pan` or `zoom`. |
| `isauthorizedGraph.keybinds` | `K`, `O`, `H` | Keys for go to source, open permission file, and help. |

## Development

Install `bun`, then push `F5` in VS Code to start the extension with the files in `examples/`. Run the tests with `bun test`.

```
src/languages/<language>/   source text -> permission model (one folder for each language)
src/languages/index.js      the list of languages, and the rules for a language
src/core/                   permission model -> graph (no language syntax)
media/                      draws the graph (no permissions, no languages)
extension.js                the connection to VS Code
```

### Add a language

1. Make `src/languages/<language>/index.js`. The comment in `src/languages/index.js` describes its exports. Use the functions in `src/core/model.js` to make the nodes.
2. Add it to the list in `src/languages/index.js`.
3. Add its file extensions to `package.json`: `customEditors`, and the `when` patterns in `menus`.
4. Add a sample to `test/languages.test.js`. These tests make sure that all languages give the same model.

No change in `src/core/`, `media/` or `extension.js` is necessary.

## License

GNU General Public License, version 3. See `LICENSE`. The interface is based on BeeTrees, which has its own credits in its repository.
