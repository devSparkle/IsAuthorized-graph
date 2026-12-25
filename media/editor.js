/*
	The graph view. It is the canvas of BeeTrees without the edit functions, and it draws the
	generic nodes from src/core/graph.js. It knows nothing about permissions or languages.
*/

(function () {
	"use strict";

	const vscode = acquireVsCodeApi();

	const ZOOM_MIN = 0.1;
	const ZOOM_MAX = 2;
	const ZOOM_STEP = 0.1;
	const START_ZOOM_MIN = 0.5;
	const DRAG_DISTANCE = 4;
	const KEEP_VISIBLE = 80;
	const SVG_NS = "http://www.w3.org/2000/svg";

	const els = {
		viewport: document.getElementById("viewport"),
		world: document.getElementById("world"),
		gridPattern: document.getElementById("grid-major"),
		gridH: document.querySelectorAll("#grid .grid-h"),
		gridV: document.querySelectorAll("#grid .grid-v"),
		lines: document.getElementById("lines"),
		nodes: document.getElementById("nodes"),
		zoomText: document.getElementById("zoom-text"),
		graphProblem: document.getElementById("graph-problem"),
		graphProblemText: document.getElementById("graph-problem-text"),
		toolHelp: document.getElementById("tool-help"),
		toolZoomOut: document.getElementById("tool-zoom-out"),
		toolZoomIn: document.getElementById("tool-zoom-in"),
		toolFit: document.getElementById("tool-fit"),
		help: document.getElementById("help"),
		helpBinds: document.getElementById("help-binds"),
		helpBlocks: document.getElementById("help-blocks"),
		helpClose: document.querySelector("#help .close"),
		error: document.getElementById("error"),
		errorText: document.getElementById("error-text"),
		errorOpenText: document.getElementById("error-open-text"),
		status: document.getElementById("status"),
		tooltip: document.getElementById("tooltip")
	};

	let settings = { keybinds: { GoToSource: "K", OpenFile: "O", Help: "H" }, mouseWheel: "pan" };
	let helpGroups = [];
	// null until the first graph arrives
	let nodes = null;
	let byId = new Map();
	let parents = new Map();
	let boxes = new Map();
	const camera = { x: 0, y: 0, zoom: 1 };
	let fitted = false;
	let selectedId = null;
	let pan = null;

	// ---------------------------------------------------------------
	// Helpers

	function clamp(n, min, max) {
		return Math.min(Math.max(n, min), max);
	}

	function el(tag, className, text) {
		const element = document.createElement(tag);
		if (className) {
			element.className = className;
		}
		if (text !== undefined) {
			element.textContent = text;
		}
		return element;
	}

	// A codicon (the icon font of VS Code). See https://microsoft.github.io/vscode-codicons/
	function icon(name) {
		const element = el("span", "codicon codicon-" + name);
		element.setAttribute("aria-hidden", "true");
		return element;
	}

	function announce(text) {
		els.status.textContent = "";
		requestAnimationFrame(() => {
			els.status.textContent = text;
		});
	}

	function guiById(id) {
		return els.nodes.querySelector(".node[data-id=\"" + CSS.escape(id) + "\"]");
	}

	// ---------------------------------------------------------------
	// Camera

	function viewSize() {
		return { x: els.viewport.clientWidth, y: els.viewport.clientHeight };
	}

	// The area that contains all nodes
	function bounds() {
		const result = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
		for (const box of boxes.values()) {
			result.minX = Math.min(result.minX, box.x);
			result.minY = Math.min(result.minY, box.y);
			result.maxX = Math.max(result.maxX, box.x + box.width);
			result.maxY = Math.max(result.maxY, box.y + box.height);
		}
		return result;
	}

	// Keeps a part of the graph in the view
	function clampCamera() {
		if (boxes.size === 0) {
			return;
		}
		const view = viewSize();
		const area = bounds();
		camera.x = clamp(camera.x, KEEP_VISIBLE - area.maxX * camera.zoom, view.x - KEEP_VISIBLE - area.minX * camera.zoom);
		camera.y = clamp(camera.y, KEEP_VISIBLE - area.maxY * camera.zoom, view.y - KEEP_VISIBLE - area.minY * camera.zoom);
	}

	function applyCamera() {
		clampCamera();
		els.world.style.transform = "translate(" + camera.x + "px, " + camera.y + "px) scale(" + camera.zoom + ")";
		// The lines are 1/zoom wide in grid units, so they stay 1 pixel wide on the screen
		els.gridPattern.setAttribute("patternTransform", "translate(" + camera.x + " " + camera.y + ") scale(" + camera.zoom + ")");
		const line = String(1 / camera.zoom);
		els.gridH.forEach((rect) => rect.setAttribute("height", line));
		els.gridV.forEach((rect) => rect.setAttribute("width", line));
		els.zoomText.textContent = (Math.round(camera.zoom * 10) / 10) + "x";
	}

	function zoomAt(x, y, newZoom) {
		const zoom = clamp(newZoom, ZOOM_MIN, ZOOM_MAX);
		camera.x = x - (x - camera.x) / camera.zoom * zoom;
		camera.y = y - (y - camera.y) / camera.zoom * zoom;
		camera.zoom = zoom;
		applyCamera();
	}

	function zoomAtCenter(zoom) {
		const view = viewSize();
		zoomAt(view.x / 2, view.y / 2, zoom);
	}

	// Zooms and pans so that all nodes are visible
	function fitGraph() {
		if (boxes.size === 0) {
			return;
		}
		const view = viewSize();
		const area = bounds();
		const width = Math.max(1, area.maxX - area.minX);
		const height = Math.max(1, area.maxY - area.minY);
		camera.zoom = clamp(Math.min((view.x - 64) / width, (view.y - 112) / height, 1), ZOOM_MIN, ZOOM_MAX);
		camera.x = view.x / 2 - (area.minX + width / 2) * camera.zoom;
		camera.y = (view.y + 48) / 2 - (area.minY + height / 2) * camera.zoom;
		applyCamera();
	}

	// The first view of a graph. Text must stay readable, so a large graph starts at its first root.
	function showStart() {
		fitGraph();
		if (camera.zoom < START_ZOOM_MIN) {
			const root = boxes.get(nodes[0].id);
			camera.zoom = START_ZOOM_MIN;
			camera.x = viewSize().x / 2 - (root.x + root.width / 2) * camera.zoom;
			camera.y = 64 - root.y * camera.zoom;
			applyCamera();
		}
	}

	// Pans so that an element is fully visible, below the toolbar (WCAG 2.4.11)
	function reveal(element) {
		const rect = element.getBoundingClientRect();
		const view = viewSize();
		const margin = 16;
		const topMargin = 48;
		if (rect.left < margin || rect.width > view.x - 2 * margin) {
			camera.x += margin - rect.left;
		} else if (rect.right > view.x - margin) {
			camera.x += view.x - margin - rect.right;
		}
		if (rect.top < topMargin || rect.height > view.y - topMargin - margin) {
			camera.y += topMargin - rect.top;
		} else if (rect.bottom > view.y - margin) {
			camera.y += view.y - margin - rect.bottom;
		}
		applyCamera();
	}

	// The canvas moves only with the camera. Focus on a hidden node must not scroll it.
	els.viewport.addEventListener("scroll", () => {
		els.viewport.scrollLeft = 0;
		els.viewport.scrollTop = 0;
	});

	// ---------------------------------------------------------------
	// Rendering

	function render(focusId) {
		els.nodes.textContent = "";
		const levels = new Map();
		for (const node of nodes) {
			const parent = parents.get(node.id);
			const siblings = parent ? parent.outputs : nodes.filter((other) => !parents.has(other.id)).map((other) => other.id);
			levels.set(node.id, parent ? levels.get(parent.id) + 1 : 1);
			const gui = buildNode(node);
			gui.setAttribute("aria-level", String(levels.get(node.id)));
			gui.setAttribute("aria-posinset", String(siblings.indexOf(node.id) + 1));
			gui.setAttribute("aria-setsize", String(siblings.length));
			els.nodes.appendChild(gui);
		}
		placeNodes();
		selectNode(byId.has(selectedId) ? selectedId : null);
		const focused = focusId && guiById(focusId);
		if (focused) {
			focused.focus({ preventScroll: true });
		}
	}

	// The browser gives the height of each node, so the layout comes after the elements
	function placeNodes() {
		boxes = window.GraphLayout.layout(nodes, (node) => {
			const gui = guiById(node.id);
			return { width: gui.offsetWidth, height: gui.offsetHeight };
		});
		for (const [id, box] of boxes) {
			const gui = guiById(id);
			gui.style.left = box.x + "px";
			gui.style.top = box.y + "px";
		}
		renderLines();
	}

	function buildNode(node) {
		const gui = el("div", "node");
		gui.dataset.id = node.id;
		gui.dataset.category = node.category;
		gui.setAttribute("role", "treeitem");
		gui.appendChild(el("div", "node-bg"));

		const header = el("div", "header");
		const headerIcon = el("div", "header-icon");
		headerIcon.appendChild(icon(node.icon));
		headerIcon.dataset.tooltip = node.description;
		header.appendChild(headerIcon);
		const titles = el("div", "titles");
		const title = el("div", "title", node.title);
		title.dataset.overflow = node.title;
		titles.appendChild(title);
		if (node.subtitle) {
			titles.appendChild(el("div", "type", node.subtitle));
		}
		header.appendChild(titles);
		gui.appendChild(header);

		if (node.rows.length > 0) {
			const params = el("div", "params");
			for (const row of node.rows) {
				const line = el("div", "param");
				line.appendChild(el("div", "param-key", row.key));
				const isLink = node.reference !== undefined && row.value === node.reference.name;
				const value = el(isLink ? "button" : "div", isLink ? "param-value param-link" : "param-value", row.value);
				if (isLink) {
					value.tabIndex = -1;
					value.dataset.tooltip = "Open the graph of " + row.value;
					value.setAttribute("aria-label", value.dataset.tooltip);
					value.addEventListener("click", () => openReference(node));
				} else {
					value.dataset.overflow = row.value;
				}
				line.appendChild(value);
				params.appendChild(line);
			}
			gui.appendChild(params);
		}
		if (node.comment) {
			const comment = el("div", "node-comment");
			comment.appendChild(icon("comment"));
			comment.appendChild(el("span", "", node.comment));
			gui.appendChild(comment);
		}
		if (node.problems.length > 0) {
			const severity = ["error", "warning", "info"].find((level) => node.problems.some((problem) => problem.severity === level));
			const marker = icon(severity);
			marker.classList.add("problem-icon");
			marker.dataset.tooltip = node.problems.map((problem) => problem.message).join("\n");
			gui.classList.add("problem-" + severity);
			header.appendChild(marker);
		}
		if (parents.has(node.id)) {
			gui.appendChild(el("div", "port input-port"));
		}
		if (node.outputs.length > 0) {
			gui.appendChild(el("div", "port output-port"));
		}

		const label = [node.title, node.subtitle].concat(node.rows.map((row) => row.key + " " + row.value));
		if (node.outputs.length > 0) {
			label.push(node.outputs.length + (node.outputs.length === 1 ? " child" : " children"));
		}
		gui.setAttribute("aria-label", label.filter((text) => text).join(", "));
		const description = [node.comment].concat(node.problems.map((problem) => problem.message)).filter((text) => text).join(". ");
		if (description) {
			gui.setAttribute("aria-description", description);
		}
		gui.dataset.vscodeContext = JSON.stringify({
			webviewSection: "node",
			isauthorizedNodeId: node.id,
			isauthorizedHasReference: node.reference !== undefined,
			preventDefaultContextMenuItems: true
		});
		return gui;
	}

	function svg(tag, attributes) {
		const element = document.createElementNS(SVG_NS, tag);
		for (const name of Object.keys(attributes)) {
			element.setAttribute(name, attributes[name]);
		}
		return element;
	}

	function renderLines() {
		els.lines.textContent = "";
		for (const node of nodes) {
			for (const childId of node.outputs) {
				const from = boxes.get(node.id);
				const to = boxes.get(childId);
				const x1 = from.x + from.width / 2;
				const y1 = from.y + from.height;
				const x2 = to.x + to.width / 2;
				// The point of the arrow head is on the port
				const y2 = to.y + 6;
				const bend = (y2 - y1) * 0.6;
				const d = "M" + x1 + " " + y1 + " C" + x1 + " " + (y1 + bend) + " " + x2 + " " + (y2 - bend) + " " + x2 + " " + y2;
				const group = svg("g", { class: "line" });
				group.appendChild(svg("path", { class: "line-hit", d: d }));
				group.appendChild(svg("path", { class: "line-stroke", d: d }));
				group.appendChild(svg("path", {
					class: "line-arrow",
					d: "M" + (x2 - 10) + " " + (y2 - 18) + " L" + (x2 + 10) + " " + (y2 - 18) + " L" + x2 + " " + (y2 - 4) + " Z"
				}));
				els.lines.appendChild(group);
			}
		}
	}

	// ---------------------------------------------------------------
	// Selection and actions

	// Only the selected node (or the first one) is in the Tab order. The arrow keys move between nodes.
	function selectNode(id) {
		selectedId = id;
		const tabId = id || (nodes.length > 0 ? nodes[0].id : null);
		for (const gui of els.nodes.children) {
			const selected = gui.dataset.id === id;
			gui.classList.toggle("selected", selected);
			gui.setAttribute("aria-selected", String(selected));
			gui.tabIndex = gui.dataset.id === tabId ? 0 : -1;
		}
	}

	function goToSource(node) {
		vscode.postMessage({ type: "goToSource", nodeId: node.id });
	}

	function openReference(node) {
		if (node.reference) {
			vscode.postMessage({ type: "openReference", nodeId: node.id });
		}
	}

	els.nodes.addEventListener("focusin", (event) => {
		const gui = event.target.closest(".node");
		if (gui) {
			selectNode(gui.dataset.id);
			if (gui.matches(":focus-visible")) {
				reveal(gui);
			}
		}
	});

	els.nodes.addEventListener("keydown", (event) => {
		const gui = event.target.closest(".node");
		const node = gui && byId.get(gui.dataset.id);
		if (!node || event.target !== gui || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
			return;
		}
		const index = nodes.indexOf(node);
		let next;
		switch (event.key) {
			case "ArrowDown": next = nodes[index + 1]; break;
			case "ArrowUp": next = nodes[index - 1]; break;
			case "Home": next = nodes[0]; break;
			case "End": next = nodes[nodes.length - 1]; break;
			case "ArrowRight": next = byId.get(node.outputs[0]); break;
			case "ArrowLeft": next = parents.get(node.id); break;
			case "Enter":
				event.preventDefault();
				goToSource(node);
				return;
			default: return;
		}
		event.preventDefault();
		if (next) {
			guiById(next.id).focus({ preventScroll: true });
		}
	});

	els.nodes.addEventListener("dblclick", (event) => {
		const gui = event.target.closest(".node");
		if (gui && !event.target.closest("button")) {
			goToSource(byId.get(gui.dataset.id));
		}
	});

	// A keybind from the settings. "Space" is the space bar. An empty value is off (WCAG 2.1.4).
	function matchesBind(event, bind) {
		if (typeof bind !== "string" || bind === "") {
			return false;
		}
		const key = event.key === " " ? "SPACE" : event.key.toUpperCase();
		return key === bind.toUpperCase();
	}

	window.addEventListener("keydown", (event) => {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		const node = byId.get(selectedId);
		if (event.key === "Escape") {
			if (!els.help.hidden) {
				toggleHelp();
			} else if (nodes) {
				selectNode(null);
			}
		} else if (matchesBind(event, settings.keybinds.Help)) {
			toggleHelp();
		} else if (node && matchesBind(event, settings.keybinds.GoToSource)) {
			goToSource(node);
		} else if (node && matchesBind(event, settings.keybinds.OpenFile)) {
			openReference(node);
		}
	});

	// ---------------------------------------------------------------
	// Mouse

	els.viewport.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 && event.button !== 1) {
			return;
		}
		const onNode = event.target.closest(".node") !== null;
		if (event.button === 0 && !onNode && nodes) {
			selectNode(null);
		}
		pan = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: camera.x, startY: camera.y, moved: false };
	});

	window.addEventListener("pointermove", (event) => {
		if (!pan || event.pointerId !== pan.id) {
			return;
		}
		if (event.buttons === 0) {
			endPan();
			return;
		}
		const dx = event.clientX - pan.x;
		const dy = event.clientY - pan.y;
		if (!pan.moved && Math.hypot(dx, dy) < DRAG_DISTANCE) {
			return;
		}
		if (!pan.moved) {
			pan.moved = true;
			// The capture comes only now, because it would take a click away from a button
			els.viewport.setPointerCapture(pan.id);
			els.viewport.classList.add("panning");
		}
		camera.x = pan.startX + dx;
		camera.y = pan.startY + dy;
		applyCamera();
	});

	function endPan() {
		pan = null;
		els.viewport.classList.remove("panning");
	}

	window.addEventListener("pointerup", endPan);
	window.addEventListener("pointercancel", endPan);

	els.viewport.addEventListener("wheel", (event) => {
		event.preventDefault();
		const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewSize().y : 1;
		let dx = event.deltaX * scale;
		let dy = event.deltaY * scale;
		if (event.ctrlKey || event.metaKey) {
			// Ctrl+wheel, and a pinch on a trackpad (the browser sets ctrlKey), zoom at the pointer
			zoomAt(event.clientX, event.clientY, camera.zoom * clamp(Math.exp(-dy / 100), 0.8, 1.25));
			return;
		}
		if (settings.mouseWheel === "zoom") {
			zoomAt(event.clientX, event.clientY, camera.zoom + clamp(-dy / 1000, -ZOOM_STEP, ZOOM_STEP));
			return;
		}
		if (event.shiftKey && dx === 0) {
			dx = dy;
			dy = 0;
		}
		camera.x -= dx;
		camera.y -= dy;
		applyCamera();
	}, { passive: false });

	// ---------------------------------------------------------------
	// Tooltips
	//
	// As WCAG 1.4.13 requires, the mouse can move onto a tooltip, Escape hides it, and it stays
	// until the mouse goes away. data-overflow is a tooltip only for text that is cut off.

	const TOOLTIP_DELAY = 500;
	const TOOLTIP_GAP = 4;
	let tooltipTarget = null;
	let tooltipTimer = null;

	function showTooltip(target, text) {
		tooltipTarget = target;
		els.tooltip.textContent = text;
		els.tooltip.hidden = false;
		const rect = target.getBoundingClientRect();
		const tip = els.tooltip.getBoundingClientRect();
		const view = viewSize();
		const x = rect.left + rect.width / 2 - tip.width / 2;
		let y = rect.bottom + TOOLTIP_GAP;
		if (y + tip.height > view.y) {
			y = rect.top - TOOLTIP_GAP - tip.height;
		}
		els.tooltip.style.left = clamp(x, TOOLTIP_GAP, Math.max(TOOLTIP_GAP, view.x - tip.width - TOOLTIP_GAP)) + "px";
		els.tooltip.style.top = clamp(y, TOOLTIP_GAP, Math.max(TOOLTIP_GAP, view.y - tip.height - TOOLTIP_GAP)) + "px";
	}

	function hideTooltip() {
		clearTimeout(tooltipTimer);
		tooltipTarget = null;
		els.tooltip.hidden = true;
	}

	document.addEventListener("pointerover", (event) => {
		clearTimeout(tooltipTimer);
		if (els.tooltip.contains(event.target) || pan) {
			return;
		}
		const target = event.target.closest("[data-tooltip], [data-overflow]");
		if (target && target === tooltipTarget) {
			return;
		}
		const text = target && (target.dataset.tooltip || (target.scrollWidth > target.clientWidth ? target.dataset.overflow : ""));
		if (text) {
			tooltipTimer = setTimeout(() => showTooltip(target, text), tooltipTarget ? 0 : TOOLTIP_DELAY);
		} else if (tooltipTarget) {
			tooltipTimer = setTimeout(hideTooltip, 150);
		}
	});
	document.addEventListener("pointerdown", hideTooltip, true);
	document.addEventListener("wheel", hideTooltip, { capture: true, passive: true });
	document.documentElement.addEventListener("pointerleave", hideTooltip);
	window.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && tooltipTarget) {
			hideTooltip();
		}
	}, true);

	// ---------------------------------------------------------------
	// Help and toolbar

	function buildHelp() {
		els.helpBinds.textContent = "";
		const bind = (value) => (typeof value === "string" && value !== "" ? value : "Off");
		const list = el("dl", "binds");
		for (const [name, key] of [
			["Go to source", bind(settings.keybinds.GoToSource) + " / Enter"],
			["Open the permission file of a check", bind(settings.keybinds.OpenFile)],
			["Help", bind(settings.keybinds.Help)],
			["Next or previous node", "↓ / ↑"],
			["First child or parent", "→ / ←"]
		]) {
			const row = el("div", "bind");
			row.appendChild(el("dt", "bind-name", name));
			const cell = el("dd", "bind-value");
			cell.appendChild(el("kbd", "bind-key", key));
			row.appendChild(cell);
			list.appendChild(row);
		}
		els.helpBinds.appendChild(list);
		els.helpBinds.appendChild(el("div", "bind-note",
			"• Drag or scroll to pan.\n"
			+ "• Ctrl+scroll, a trackpad pinch or the zoom buttons zoom.\n"
			+ "• Double-click a node to go to its source.\n"
			+ "• Right-click a node for its actions."));

		els.helpBlocks.textContent = "";
		for (const group of helpGroups) {
			const box = el("section", "help-group");
			const heading = el("h4", "help-group-title", group.name);
			heading.dataset.category = group.category;
			box.appendChild(heading);
			for (const node of group.nodes) {
				const block = el("div", "help-block");
				block.dataset.category = node.category;
				const title = el("h5", "help-block-title");
				const titleIcon = icon(node.icon);
				titleIcon.classList.add("help-block-icon");
				title.appendChild(titleIcon);
				title.appendChild(document.createTextNode(node.title));
				block.appendChild(title);
				block.appendChild(el("div", "help-block-text", node.description));
				box.appendChild(block);
			}
			els.helpBlocks.appendChild(box);
		}
	}

	function toggleHelp() {
		els.help.hidden = !els.help.hidden;
		els.toolHelp.setAttribute("aria-expanded", String(!els.help.hidden));
		(els.help.hidden ? els.toolHelp : els.helpClose).focus({ preventScroll: true });
	}

	const zoomIn = () => zoomAtCenter(camera.zoom + ZOOM_STEP);
	const zoomOut = () => zoomAtCenter(camera.zoom - ZOOM_STEP);

	els.toolHelp.addEventListener("click", toggleHelp);
	els.helpClose.addEventListener("click", toggleHelp);
	els.toolZoomIn.addEventListener("click", zoomIn);
	els.toolZoomOut.addEventListener("click", zoomOut);
	els.toolFit.addEventListener("click", fitGraph);
	els.errorOpenText.addEventListener("click", () => vscode.postMessage({ type: "openAsText" }));

	let lastView = viewSize();
	window.addEventListener("resize", () => {
		// Keep the same point in the center
		const view = viewSize();
		camera.x += (view.x - lastView.x) / 2;
		camera.y += (view.y - lastView.y) / 2;
		lastView = view;
		applyCamera();
	});

	// ---------------------------------------------------------------
	// Messages from the extension

	function showProblem(text) {
		// Without a graph, the message is in the center. Otherwise the last graph stays.
		const hasGraph = nodes !== null && nodes.length > 0;
		els.error.hidden = !text || hasGraph;
		els.errorText.textContent = text;
		els.graphProblem.hidden = !text || !hasGraph;
		els.graphProblemText.textContent = text;
		if (text) {
			announce(text);
		}
	}

	function receiveGraph(graph, message) {
		const active = document.activeElement;
		const focused = active && active.closest(".node");
		nodes = graph.nodes;
		byId = new Map(nodes.map((node) => [node.id, node]));
		parents = new Map(nodes.flatMap((node) => node.outputs.map((id) => [id, node])));
		render(focused ? focused.dataset.id : null);
		if (!fitted && nodes.length > 0) {
			fitted = true;
			showStart();
		} else {
			applyCamera();
		}
		showProblem(message || "");
	}

	function applySettings(value) {
		settings = value;
		document.body.classList.toggle("reduce-motion", settings.reduceMotion === true);
		buildHelp();
	}

	window.addEventListener("message", (event) => {
		const message = event.data;
		switch (message.type) {
			case "init":
				helpGroups = message.helpGroups;
				applySettings(message.settings);
				break;
			case "settings":
				applySettings(message.settings);
				break;
			case "graph":
				receiveGraph(message.graph, message.message);
				break;
			case "error":
				showProblem(message.message);
				break;
			case "command": {
				const node = byId.get(message.nodeId || selectedId);
				const commands = { zoomIn: zoomIn, zoomOut: zoomOut, fitGraph: fitGraph, showHelp: toggleHelp };
				if (commands[message.command]) {
					commands[message.command]();
				} else if (node && message.command === "goToSource") {
					goToSource(node);
				} else if (node && message.command === "openReference") {
					openReference(node);
				}
				break;
			}
		}
	});

	// The icon font and the editor font can change the height of the nodes
	document.fonts.ready.then(() => {
		if (nodes) {
			placeNodes();
			applyCamera();
		}
	});

	buildHelp();
	vscode.postMessage({ type: "ready" });
})();
