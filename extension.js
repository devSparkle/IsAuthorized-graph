const vscode = require("vscode");
const { analyze } = require("./src/core/analyze");
const { helpGroups } = require("./src/core/graph");
const { languageForPath } = require("./src/languages");

const VIEW_TYPE = "isauthorizedGraph.editor";
const SECTION = "isauthorizedGraph";
const CONTEXT_KEY = "isauthorizedGraph.hasPermissions";
const EXCLUDE = "**/node_modules/**";
// Larger files are probably generated. A graph still opens for them, but not the title button.
const DETECT_MAX_LENGTH = 500000;
const WEBVIEW_COMMANDS = ["goToSource", "openReference", "zoomIn", "zoomOut", "fitGraph", "showHelp"];
const SEVERITIES = {
	error: vscode.DiagnosticSeverity.Error,
	warning: vscode.DiagnosticSeverity.Warning,
	info: vscode.DiagnosticSeverity.Information
};

function getSettings() {
	const config = vscode.workspace.getConfiguration(SECTION);
	return {
		keybinds: config.get("keybinds"),
		mouseWheel: config.get("mouseWheel"),
		reduceMotion: vscode.workspace.getConfiguration("workbench").get("reduceMotion") === "on"
	};
}

function analyzeDocument(document) {
	const functionNames = vscode.workspace.getConfiguration(SECTION, document.uri).get("functionNames", []);
	return analyze(languageForPath(document.uri.path), document.getText(), document.uri.path, { functionNames: functionNames });
}

function rangeFrom(document, range) {
	return new vscode.Range(document.positionAt(range[0]), document.positionAt(range[1]));
}

function getNonce() {
	return require("crypto").randomBytes(16).toString("hex");
}

function showError(error) {
	console.error("IsAuthorized Graph:", error);
	vscode.window.showErrorMessage("IsAuthorized Graph: " + error.message);
}

class GraphEditorProvider {
	constructor(context, diagnostics) {
		this.context = context;
		this.diagnostics = diagnostics;
		this.sessions = new Set();
	}

	async resolveCustomTextEditor(document, panel) {
		const { extensionUri } = this.context;
		const media = vscode.Uri.joinPath(extensionUri, "media");
		const codicons = vscode.Uri.joinPath(extensionUri, "node_modules", "@vscode", "codicons", "dist");
		panel.webview.options = { enableScripts: true, localResourceRoots: [media, codicons] };

		const session = { document: document, panel: panel, nodes: new Map(), version: -1, timer: undefined };
		this.sessions.add(session);

		const subscriptions = [
			vscode.workspace.onDidChangeTextDocument((event) => {
				if (event.document === document && event.contentChanges.length > 0) {
					clearTimeout(session.timer);
					session.timer = setTimeout(() => this.update(session), 150);
				}
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration(SECTION) || event.affectsConfiguration("workbench.reduceMotion")) {
					panel.webview.postMessage({ type: "settings", settings: getSettings() });
					this.update(session);
				}
			}),
			panel.webview.onDidReceiveMessage((message) => {
				this.receive(session, message).catch(showError);
			})
		];
		panel.onDidDispose(() => {
			clearTimeout(session.timer);
			subscriptions.forEach((subscription) => subscription.dispose());
			this.sessions.delete(session);
			// The problems stay while another graph shows the same file
			if (![...this.sessions].some((other) => other.document === document)) {
				this.diagnostics.delete(document.uri);
			}
		});
		panel.webview.html = this.getHtml(panel.webview, media, codicons);
	}

	async receive(session, message) {
		switch (message.type) {
			case "ready":
				session.panel.webview.postMessage({
					type: "init",
					settings: getSettings(),
					helpGroups: helpGroups(languageForPath(session.document.uri.path).checks)
				});
				this.update(session);
				break;
			case "goToSource":
				await this.goToSource(session, message.nodeId);
				break;
			case "openReference": {
				const node = session.nodes.get(message.nodeId);
				if (node && node.reference) {
					await this.openReference(session, node.reference);
				}
				break;
			}
			case "openAsText":
				await vscode.commands.executeCommand("vscode.openWith", session.document.uri, "default", session.panel.viewColumn);
				break;
		}
	}

	update(session) {
		const { document, panel } = session;
		let result;
		try {
			result = analyzeDocument(document);
		} catch (error) {
			if (error.name !== "LanguageError") {
				showError(error);
			}
			// The view keeps the last graph, for example while the user types
			const position = document.positionAt(error.offset || 0);
			panel.webview.postMessage({ type: "error", message: "Line " + (position.line + 1) + ": " + error.message });
			return;
		}
		session.nodes = new Map(result.graph.nodes.map((node) => [node.id, node]));
		session.version = document.version;
		panel.webview.postMessage({
			type: "graph",
			graph: result.graph,
			message: result.permissions.length === 0 ? "This file has no permissions." : ""
		});
		this.diagnostics.set(document.uri, result.graph.nodes.flatMap((node) => node.problems.map((problem) => {
			const diagnostic = new vscode.Diagnostic(rangeFrom(document, node.range), problem.message, SEVERITIES[problem.severity]);
			diagnostic.source = "IsAuthorized Graph";
			return diagnostic;
		})));
	}

	// Selects the source of a node, in the text editor of the file if there is one
	async goToSource(session, nodeId) {
		const { document, panel } = session;
		if (session.version !== document.version) {
			this.update(session);
		}
		const node = session.nodes.get(nodeId);
		if (!node) {
			return;
		}
		const open = vscode.window.visibleTextEditors.find((editor) => editor.document === document);
		const beside = vscode.workspace.getConfiguration(SECTION).get("openSourceBeside", true);
		await vscode.window.showTextDocument(document, {
			viewColumn: open ? open.viewColumn : beside ? vscode.ViewColumn.Beside : panel.viewColumn,
			selection: rangeFrom(document, node.range)
		});
	}

	async openReference(session, reference) {
		// A "?" in the search is any character, so names with special characters are safe
		const patterns = reference.files.map((file) => file.replace(/[^\w ./-]/g, "?"));
		const found = await vscode.workspace.findFiles("**/{" + patterns.join(",") + "}", EXCLUDE, 200);
		const files = found.filter((uri) => reference.files.some((file) => uri.path.endsWith("/" + file)));
		// Permission files are usually in a folder with a name such as "Permissions Files"
		const inFolder = files.filter((uri) => /permission/i.test(uri.path.slice(0, uri.path.lastIndexOf("/"))));
		const choices = inFolder.length > 0 ? inFolder : files;
		if (choices.length === 0) {
			vscode.window.showWarningMessage("IsAuthorized Graph: There is no permission file with the name \"" + reference.name + "\" in the workspace.");
			return;
		}
		let target = choices[0];
		if (choices.length > 1) {
			const picked = await vscode.window.showQuickPick(
				choices.map((uri) => ({ label: vscode.workspace.asRelativePath(uri), uri: uri })),
				{ title: "Permission file \"" + reference.name + "\"", placeHolder: "More than one file has this name" }
			);
			if (!picked) {
				return;
			}
			target = picked.uri;
		}
		await vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE, session.panel.viewColumn);
	}

	runWebviewCommand(command, arg) {
		const session = [...this.sessions].find((other) => other.panel.active);
		if (session) {
			const nodeId = arg && typeof arg.isauthorizedNodeId === "string" ? arg.isauthorizedNodeId : undefined;
			session.panel.webview.postMessage({ type: "command", command: command, nodeId: nodeId });
		}
	}

	getHtml(webview, media, codicons) {
		const nonce = getNonce();
		const uri = (folder, file) => webview.asWebviewUri(vscode.Uri.joinPath(folder, file));
		const button = (id, iconName, label) => `<button id="${id}" class="tool icon-only" data-tooltip="${label}" aria-label="${label}"><span class="codicon codicon-${iconName}" aria-hidden="true"></span></button>`;
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link href="${uri(codicons, "codicon.css")}" rel="stylesheet">
	<link href="${uri(media, "editor.css")}" rel="stylesheet">
	<title>IsAuthorized Graph</title>
</head>
<body>
	<div id="viewport" data-vscode-context='{"webviewSection": "canvas", "preventDefaultContextMenuItems": true}'>
		<svg id="grid" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
			<defs>
				<pattern id="grid-minor" width="12" height="12" patternUnits="userSpaceOnUse">
					<rect class="grid-minor grid-h" width="12" height="1"></rect>
					<rect class="grid-minor grid-v" width="1" height="12"></rect>
				</pattern>
				<pattern id="grid-major" width="72" height="72" patternUnits="userSpaceOnUse">
					<rect width="72" height="72" fill="url(#grid-minor)"></rect>
					<rect class="grid-major grid-h" width="72" height="1"></rect>
					<rect class="grid-major grid-v" width="1" height="72"></rect>
				</pattern>
			</defs>
			<rect width="100%" height="100%" fill="url(#grid-major)"></rect>
		</svg>
		<div id="world">
			<svg id="lines" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"></svg>
			<div id="nodes" role="tree" aria-label="Permission graph" aria-describedby="graph-hint"></div>
		</div>
	</div>
	<div id="toolbar">
		<button id="tool-help" class="tool" data-tooltip="Help" aria-haspopup="dialog" aria-expanded="false" aria-controls="help"><span class="codicon codicon-question" aria-hidden="true"></span>Help</button>
		${button("tool-zoom-out", "zoom-out", "Zoom Out")}
		<span id="zoom-text" data-tooltip="Zoom">1x</span>
		${button("tool-zoom-in", "zoom-in", "Zoom In")}
		${button("tool-fit", "screen-full", "Show the Full Graph")}
		<span id="graph-problem" hidden><span class="codicon codicon-error" aria-hidden="true"></span><span id="graph-problem-text"></span></span>
	</div>
	<div id="graph-hint" class="sr-only">Arrow keys move between nodes. Enter goes to the source of a node. Shift F10 opens the node actions.</div>
	<div id="help" class="popup" role="dialog" aria-labelledby="help-title" hidden>
		<div class="help-header">
			<div class="help-logo" aria-hidden="true"><span class="codicon codicon-type-hierarchy"></span></div>
			<div class="help-titles">
				<h2 id="help-title" class="help-title">IsAuthorized Graph</h2>
				<div class="help-version">The interface comes from BeeTrees</div>
			</div>
			<button class="close" aria-label="Close Help"><span class="codicon codicon-close" aria-hidden="true"></span></button>
		</div>
		<div id="help-content">
			<h3 class="help-section-title">Controls</h3>
			<div id="help-binds"></div>
			<h3 class="help-section-title">Nodes</h3>
			<div id="help-blocks"></div>
		</div>
	</div>
	<div id="error" role="group" aria-labelledby="error-text" hidden>
		<div id="error-text"></div>
		<button id="error-open-text" class="button">Open as Text</button>
	</div>
	<div id="status" class="sr-only" role="status"></div>
	<div id="tooltip" role="tooltip" aria-hidden="true" hidden></div>
	<script nonce="${nonce}" src="${uri(media, "layout.js")}"></script>
	<script nonce="${nonce}" src="${uri(media, "editor.js")}"></script>
</body>
</html>`;
	}
}

function activeUri() {
	const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
	return tab && tab.input && tab.input.uri instanceof vscode.Uri ? tab.input.uri : undefined;
}

async function openGraph(uri, viewColumn) {
	const target = uri instanceof vscode.Uri ? uri : activeUri();
	if (!target || !languageForPath(target.path)) {
		vscode.window.showWarningMessage("IsAuthorized Graph: Open a source file in a supported language first.");
		return;
	}
	await vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE, viewColumn);
}

async function openAsText(uri) {
	const target = uri instanceof vscode.Uri ? uri : activeUri();
	if (target) {
		await vscode.commands.executeCommand("vscode.openWith", target, "default");
	}
}

/**
 * Shows the graph button in the editor title only for files that contain permissions.
 */
function registerDetection(context) {
	let timer;
	const detect = () => {
		const editor = vscode.window.activeTextEditor;
		let found = false;
		if (editor && languageForPath(editor.document.uri.path) && editor.document.getText().length <= DETECT_MAX_LENGTH) {
			try {
				found = analyzeDocument(editor.document).certain;
			} catch (error) {
				if (error.name === "LanguageError") {
					// The file has a syntax error now, so keep the last result
					return;
				}
				console.error("IsAuthorized Graph:", error);
			}
		}
		vscode.commands.executeCommand("setContext", CONTEXT_KEY, found);
	};
	const schedule = (delay) => {
		clearTimeout(timer);
		timer = setTimeout(detect, delay);
	};
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor(() => {
			// The result of a different file must not stay
			vscode.commands.executeCommand("setContext", CONTEXT_KEY, false);
			schedule(50);
		}),
		vscode.workspace.onDidChangeTextDocument((event) => {
			if (vscode.window.activeTextEditor && event.document === vscode.window.activeTextEditor.document) {
				schedule(500);
			}
		}),
		{ dispose: () => clearTimeout(timer) }
	);
	schedule(0);
}

function activate(context) {
	const diagnostics = vscode.languages.createDiagnosticCollection(SECTION);
	const provider = new GraphEditorProvider(context, diagnostics);
	context.subscriptions.push(
		diagnostics,
		vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
			webviewOptions: { retainContextWhenHidden: true },
			supportsMultipleEditorsPerDocument: true
		}),
		vscode.commands.registerCommand(SECTION + ".open", (uri) => openGraph(uri)),
		vscode.commands.registerCommand(SECTION + ".openToSide", (uri) => openGraph(uri, vscode.ViewColumn.Beside)),
		vscode.commands.registerCommand(SECTION + ".openAsText", openAsText),
		...WEBVIEW_COMMANDS.map((command) => vscode.commands.registerCommand(SECTION + "." + command, (arg) => provider.runWebviewCommand(command, arg)))
	);
	registerDetection(context);
}

function deactivate() {}

module.exports = { activate, deactivate };
