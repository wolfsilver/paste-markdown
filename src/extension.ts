import * as vscode from 'vscode';
import * as path from 'path';
import TurndownService from 'turndown';
import highlightedCodeBlock from './rules/highlighted-code-block';
import strikethrough from './rules/strikethrough';
import tables from './rules/tables';
import taskListItems from './rules/task-list-items';

// 创建输出通道
const outputChannel = vscode.window.createOutputChannel('Paste Markdown');

/**
 * 日志记录器
 */
class Logger {
	static log(message: string, ...args: unknown[]) {
		const timestamp = new Date().toISOString();
		const logMessage = `[${timestamp}] ${message}`;
		outputChannel.appendLine(logMessage);
		if (args.length > 0) {
			outputChannel.appendLine(`  Args: ${JSON.stringify(args, null, 2)}`);
		}
		console.log(logMessage, ...args);
	}

	static error(message: string, error?: unknown) {
		const timestamp = new Date().toISOString();
		const logMessage = `[${timestamp}] ERROR: ${message}`;
		outputChannel.appendLine(logMessage);
		if (error) {
			if (error instanceof Error) {
				outputChannel.appendLine(`  Error: ${error.message}`);
				if (error.stack) {
					outputChannel.appendLine(`  Stack: ${error.stack}`);
				}
			} else {
				outputChannel.appendLine(`  Error: ${String(error)}`);
			}
		}
		console.error(logMessage, error);
	}

	static warn(message: string, ...args: unknown[]) {
		const timestamp = new Date().toISOString();
		const logMessage = `[${timestamp}] WARN: ${message}`;
		outputChannel.appendLine(logMessage);
		if (args.length > 0) {
			outputChannel.appendLine(`  Args: ${JSON.stringify(args, null, 2)}`);
		}
		console.warn(logMessage, ...args);
	}

	static info(message: string, ...args: unknown[]) {
		const timestamp = new Date().toISOString();
		const logMessage = `[${timestamp}] INFO: ${message}`;
		outputChannel.appendLine(logMessage);
		if (args.length > 0) {
			outputChannel.appendLine(`  Args: ${JSON.stringify(args, null, 2)}`);
		}
		console.info(logMessage, ...args);
	}

	static debug(message: string, ...args: unknown[]) {
		const timestamp = new Date().toISOString();
		const logMessage = `[${timestamp}] DEBUG: ${message}`;
		outputChannel.appendLine(logMessage);
		if (args.length > 0) {
			outputChannel.appendLine(`  Args: ${JSON.stringify(args, null, 2)}`);
		}
		console.debug(logMessage, ...args);
	}

	static show() {
		outputChannel.show();
	}
}

/**
 * File path generator for creating unique file names
	*/
class NewFilePathGenerator {
	private readonly _usedPaths = new Set<string>();

	constructor() {
		Logger.debug('NewFilePathGenerator initialized');
	} async getNewFilePath(
		document: vscode.TextDocument,
		fileName: string,
		token: vscode.CancellationToken
	): Promise<{ readonly uri: vscode.Uri; readonly overwrite: boolean } | undefined> {
		Logger.debug('Generating new file path', { fileName, documentUri: document.uri.toString() });

		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			Logger.warn('No workspace folder found');
			return undefined;
		}

		const ext = path.extname(fileName);
		const baseName = path.basename(fileName, ext);

		for (let i = 0; ; ++i) {
			if (token.isCancellationRequested) {
				return undefined;
			}

			const name = i === 0 ? baseName : `${baseName}-${i}`;
			const uri = vscode.Uri.joinPath(workspaceFolder.uri, name + ext);

			if (this._wasPathAlreadyUsed(uri)) {
				continue;
			}

			// Check if file exists
			try {
				await vscode.workspace.fs.stat(uri);
			} catch {
				// Does not exist
				this._usedPaths.add(uri.toString());
				Logger.info('Generated new file path', { path: uri.toString(), fileName });
				return { uri, overwrite: false };
			}
		}
	}

	private _wasPathAlreadyUsed(uri: vscode.Uri) {
		return this._usedPaths.has(uri.toString());
	}
}

/**
 * Provider for pasting Markdown content
 */
class PasteMarkdownEditProvider implements vscode.DocumentPasteEditProvider {

	static readonly markdownKind = vscode.DocumentDropOrPasteEditKind.Empty.append('text', 'markdown');
	static readonly imageKind = vscode.DocumentDropOrPasteEditKind.Empty.append('text', 'markdown', 'image');
	static readonly textKind = vscode.DocumentDropOrPasteEditKind.Text;

	private readonly _pathGenerator = new NewFilePathGenerator();

	constructor() {
		Logger.info('PasteMarkdownEditProvider initialized');
	}

	/**
	 * Check if the given text is likely Markdown by detecting common syntax
	 */
	private isMarkdown(text: string): boolean {
		// Regex patterns for common Markdown elements
		const headingRegex = /^#{1,6}\s+/m; // Headings like # Title
		const listRegex = /^[\s]*[-*+]\s+/m; // Unordered lists like - item
		const linkRegex = /\[.*?\]\(.*?\)/; // Links like [text](url)
		const codeBlockRegex = /```[\s\S]*?```/; // Code blocks
		const boldItalicRegex = /(\*\*.*?\*\*|\*.*?\*)/; // Bold/italic like **bold** or *italic*

		// Check if text contains at least one Markdown feature
		const isMarkdownText = headingRegex.test(text) ||
			listRegex.test(text) ||
			linkRegex.test(text) ||
			codeBlockRegex.test(text) ||
			boldItalicRegex.test(text);

		Logger.debug('Checking if text is markdown', {
			textLength: text.length,
			isMarkdown: isMarkdownText,
			textPreview: text.substring(0, 100) + (text.length > 100 ? '...' : '')
		});

		return isMarkdownText;
	}

	/**
	 * Invoked on paste
	 */
	async provideDocumentPasteEdits(
		document: vscode.TextDocument,
		ranges: readonly vscode.Range[],
		dataTransfer: vscode.DataTransfer,
		context: vscode.DocumentPasteEditContext,
		token: vscode.CancellationToken
	): Promise<vscode.DocumentPasteEdit[] | undefined> {
		Logger.info('Paste operation started', {
			documentUri: document.uri.toString(),
			rangesCount: ranges.length,
			hasTextPlain: dataTransfer.get('text/plain') !== undefined,
			hasTextHtml: dataTransfer.get('text/html') !== undefined,
			hasImagePng: dataTransfer.get('image/png') !== undefined,
			hasImageJpeg: dataTransfer.get('image/jpeg') !== undefined
		});

		// First try to handle image files
		const imageEdit = await this._createEditForMediaFiles(document, dataTransfer, token);
		if (imageEdit || token.isCancellationRequested) {
			return imageEdit ? [imageEdit] : undefined;
		}

		// Then try to handle HTML to Markdown conversion
		return this._createEditForHtmlContent(ranges, dataTransfer, token);
	}

	/**
	 * Create edit for media files (images)
	 */
	private async _createEditForMediaFiles(
		document: vscode.TextDocument,
		dataTransfer: vscode.DataTransfer,
		token: vscode.CancellationToken,
	): Promise<vscode.DocumentPasteEdit | undefined> {
		Logger.debug('Checking for media files in data transfer');

		// Check for image data (e.g., PNG or JPEG)
		const imageDataTransferItem = dataTransfer.get('image/png') || dataTransfer.get('image/jpeg');
		if (!imageDataTransferItem) {
			Logger.debug('No image data found in data transfer');
			return undefined;
		}

		Logger.info('Image data found in data transfer');
		const file = imageDataTransferItem.asFile();
		if (!file) {
			Logger.warn('Failed to get file from image data transfer item');
			return undefined;
		}

		// Handle file with URI (like VS Code's dropOrPasteResource.ts)
		if (file.uri) {
			Logger.debug('Handling file with URI', { uri: file.uri.toString(), fileName: file.name });
			return this._createEditFromFileUri(document, file, token);
		}

		// Handle file with binary data
		Logger.debug('Handling file with binary data', { fileName: file.name });
		try {
			const data = await file.data();
			if (data) {
				Logger.info('Successfully read file binary data', { dataSize: data.length });
				return this._createEditFromFileData(document, file, token);
			}
		} catch (error) {
			Logger.error('Failed to read file binary data', error);
			// No data available
		}

		return undefined;
	}

	/**
	 * Create edit from file URI
	 */
	private async _createEditFromFileUri(
		document: vscode.TextDocument,
		file: vscode.DataTransferFile,
		token: vscode.CancellationToken,
	): Promise<vscode.DocumentPasteEdit | undefined> {
		if (!file.uri) {
			Logger.warn('No URI found in file');
			return undefined;
		}

		// Determine filename
		const fileName = file.name || path.basename(file.uri.path) || 'copied_image.png';
		Logger.debug('Processing file URI', { uri: file.uri.toString(), fileName });

		// Generate new file path
		const newFilePath = await this._pathGenerator.getNewFilePath(document, fileName, token);
		if (!newFilePath || token.isCancellationRequested) {
			Logger.warn('Failed to generate new file path or operation cancelled');
			return undefined;
		}

		try {
			// Ensure we have a valid file URI (handle non-standard URIs)
			let sourceUri = file.uri;
			if (sourceUri.scheme !== 'file') {
				let uriString = sourceUri.toString();
				uriString = decodeURIComponent(uriString);
				if (uriString.includes(':\\')) {
					// Windows path detected, create proper file URI
					const windowsPath = uriString.replace(/^[^:]+:/, '').replace(/\//g, '\\');
					sourceUri = vscode.Uri.file(windowsPath);
				} else {
					throw new Error(`Unsupported URI scheme: ${sourceUri.scheme}`);
				}
			}

			// Read and copy the file
			const sourceData = await vscode.workspace.fs.readFile(sourceUri);
			const snippet = this._createImageSnippet(newFilePath.uri, file.name || 'alt text');

			Logger.info('Successfully created image edit from URI', {
				sourceUri: sourceUri.toString(),
				targetUri: newFilePath.uri.toString(),
				dataSize: sourceData.length
			});

			// Create paste edit with additional workspace edit
			const pasteEdit = new vscode.DocumentPasteEdit(snippet, "Insert Image as Markdown", PasteMarkdownEditProvider.imageKind);
			pasteEdit.additionalEdit = new vscode.WorkspaceEdit();
			pasteEdit.additionalEdit.createFile(newFilePath.uri, {
				contents: sourceData,
				overwrite: newFilePath.overwrite,
			});
			pasteEdit.yieldTo = [PasteMarkdownEditProvider.textKind];

			return pasteEdit;
		} catch (error) {
			Logger.error('Failed to copy image file', error);
			// Fallback to direct reference
			const snippet = this._createImageSnippet(file.uri, file.name || 'alt text');
			const pasteEdit = new vscode.DocumentPasteEdit(snippet, "Insert Image Reference", PasteMarkdownEditProvider.imageKind);
			pasteEdit.yieldTo = [PasteMarkdownEditProvider.textKind];
			return pasteEdit;
		}
	}

	/**
	 * Create edit from file binary data
	 */
	private async _createEditFromFileData(
		document: vscode.TextDocument,
		file: vscode.DataTransferFile,
		token: vscode.CancellationToken,
	): Promise<vscode.DocumentPasteEdit | undefined> {
		if (!file.data) {
			return undefined;
		}

		const fileData = await file.data();
		if (token.isCancellationRequested) {
			return undefined;
		}

		// Determine filename
		const fileName = file.name || 'pasted_image.png';

		// Generate new file path
		const newFilePath = await this._pathGenerator.getNewFilePath(document, fileName, token);
		if (!newFilePath || token.isCancellationRequested) {
			// Fallback to base64 if no workspace
			const base64Data = Array.from(fileData, byte => String.fromCharCode(byte)).join('');
			const base64Encoded = btoa(base64Data);
			const snippet = new vscode.SnippetString();
			snippet.appendText(`![${file.name || 'alt text'}](data:image/png;base64,${base64Encoded})`);
			const pasteEdit = new vscode.DocumentPasteEdit(snippet, "Insert Image as Base64", PasteMarkdownEditProvider.imageKind);
			pasteEdit.yieldTo = [PasteMarkdownEditProvider.textKind];
			return pasteEdit;
		}

		try {
			const snippet = this._createImageSnippet(newFilePath.uri, file.name || 'alt text');

			// Create paste edit with additional workspace edit
			const pasteEdit = new vscode.DocumentPasteEdit(snippet, "Insert Image as Markdown", PasteMarkdownEditProvider.imageKind);
			pasteEdit.additionalEdit = new vscode.WorkspaceEdit();
			pasteEdit.additionalEdit.createFile(newFilePath.uri, {
				contents: fileData,
				overwrite: newFilePath.overwrite,
			});
			pasteEdit.yieldTo = [PasteMarkdownEditProvider.textKind];

			return pasteEdit;
		} catch (error) {
			console.error('Failed to save image file:', error);
			// Fallback to base64 encoding
			const base64Data = Array.from(fileData, byte => String.fromCharCode(byte)).join('');
			const base64Encoded = btoa(base64Data);
			const snippet = new vscode.SnippetString();
			snippet.appendText(`![${file.name || 'alt text'}](data:image/png;base64,${base64Encoded})`);
			const pasteEdit = new vscode.DocumentPasteEdit(snippet, "Insert Image as Base64", PasteMarkdownEditProvider.imageKind);
			pasteEdit.yieldTo = [PasteMarkdownEditProvider.textKind];
			return pasteEdit;
		}
	}

	/**
	 * Create image snippet with proper path escaping
	 */
	private _createImageSnippet(imageUri: vscode.Uri, altText: string): vscode.SnippetString {
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		let imagePath: string;

		if (workspaceFolder && imageUri.toString().startsWith(workspaceFolder.uri.toString())) {
			// Get relative path from workspace root
			imagePath = path.relative(workspaceFolder.uri.fsPath, imageUri.fsPath).replace(/\\/g, '/');
		} else {
			// Use full path if not in workspace
			imagePath = imageUri.fsPath;
		}

		const snippet = new vscode.SnippetString();
		snippet.appendText(`![${altText}](${escapeMarkdownLinkPath(imagePath)})`);
		return snippet;
	}

	/**
	 * Create edit for HTML content conversion
	 */
	private async _createEditForHtmlContent(
		ranges: readonly vscode.Range[],
		dataTransfer: vscode.DataTransfer,
		token: vscode.CancellationToken
	): Promise<vscode.DocumentPasteEdit[] | undefined> {
		Logger.debug('Checking for HTML content to convert');

		// Also read the text data in the clipboard
		const textDataTransferItem = dataTransfer.get('text/plain');
		if (!textDataTransferItem) {
			Logger.debug('No text/plain data found');
			return;
		}

		const text = await textDataTransferItem.asString();
		if (token.isCancellationRequested) {
			Logger.debug('Operation cancelled while reading text');
			return;
		}

		Logger.debug('Text data found', { textLength: text.length, textPreview: text.substring(0, 100) });

		// Check for HTML data
		const htmlDataTransferItem = dataTransfer.get('text/html');
		if (!htmlDataTransferItem) {
			Logger.debug('No text/html data found');
			return;
		}

		let finalText = text;
		if (htmlDataTransferItem) {
			const html = await htmlDataTransferItem.asString();
			if (token.isCancellationRequested) {
				Logger.debug('Operation cancelled while reading HTML');
				return;
			}
			Logger.debug('HTML data found', { htmlLength: html.length, htmlPreview: html.substring(0, 200) });
			finalText = this.convertHtmlToMarkdown(html, text);
			Logger.info('HTML converted to markdown', {
				originalLength: html.length,
				convertedLength: finalText.length,
				conversionChanged: text !== finalText
			});
		}

		if (text === finalText) {
			return;
		}

		// Build a snippet to insert
		const snippet = new vscode.SnippetString();
		snippet.appendText(finalText);

		// Check if the text is already Markdown
		if (this.isMarkdown(text)) {
			const textSnippet = new vscode.SnippetString();
			textSnippet.appendText(text);
			const edit = new vscode.DocumentPasteEdit(snippet, "Insert Markdown", PasteMarkdownEditProvider.markdownKind);
			edit.yieldTo = [PasteMarkdownEditProvider.textKind];
			return [edit];
		}

		return [
			new vscode.DocumentPasteEdit(snippet, "Insert Markdown", PasteMarkdownEditProvider.markdownKind),
		];
	}

	/**
	 * Convert HTML to Markdown using Turndown for comprehensive support
	 */
	private convertHtmlToMarkdown(html: string, fallbackText: string): string {
		Logger.debug('Starting HTML to Markdown conversion using Turndown');
		const sanitizedHtml = this.sanitizeHtmlForMarkdownConversion(html);
		const htmlForConversion = sanitizedHtml || html;
		const normalizedFallbackText = fallbackText.trim();

		if (!htmlForConversion) {
			return normalizedFallbackText;
		}

		try {
			const turndownService = new TurndownService({
				headingStyle: 'atx',
				hr: '---',
				bulletListMarker: '-',
				codeBlockStyle: 'fenced'
			});

			turndownService.use([
				highlightedCodeBlock,
				strikethrough,
				tables,
				taskListItems
			]);

			const markdown = turndownService.turndown(htmlForConversion).trim();
			Logger.debug('Turndown conversion completed', { markdownLength: markdown.length });

			if (markdown) {
				const preferredMarkdown = this.preferPlainTextFallback(markdown, normalizedFallbackText);
				Logger.info('Turndown conversion successful', {
					usedPlainTextFallback: preferredMarkdown !== markdown,
				});
				return preferredMarkdown;
			}
			Logger.warn('Turndown conversion produced empty output, falling back');
		} catch (error) {
			Logger.error('Turndown conversion failed', error);
		}

		// Fallback to original logic if turndown fails or produces poor results
		return this.fallbackConvertHtmlToMarkdown(htmlForConversion, normalizedFallbackText || fallbackText);
	}

	private sanitizeHtmlForMarkdownConversion(html: string): string {
		const sanitizedHtml = html
			.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
			.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
			.replace(/<xml\b[^>]*>[\s\S]*?<\/xml>/gi, '')
			.replace(/<meta\b[^>]*>/gi, '')
			.replace(/<link\b[^>]*>/gi, '')
			.replace(/<!--[\s\S]*?-->/g, '')
			.trim();

		Logger.debug('Sanitized HTML for conversion', {
			originalLength: html.length,
			sanitizedLength: sanitizedHtml.length,
			changed: sanitizedHtml !== html,
		});

		return sanitizedHtml;
	}

	private preferPlainTextFallback(markdown: string, fallbackText: string): string {
		if (!fallbackText) {
			return markdown;
		}

		if (!this.containsClipboardNoise(markdown) || this.containsClipboardNoise(fallbackText)) {
			return markdown;
		}

		Logger.warn('Converted markdown still contains clipboard noise, using plain text fallback');
		return fallbackText;
	}

	private containsClipboardNoise(text: string): boolean {
		if (!text || text.includes('```')) {
			return false;
		}

		return /mso-[\w-]+/i.test(text)
			|| /<!--[\s\S]*?-->/.test(text)
			|| /(?:^|\s)(?:br|col|font|p|table|tbody|td|th|tr)\s*\{[^}]+\}/i.test(text);
	}

	/**
	 * Fallback conversion for specific elements
	 */
	private fallbackConvertHtmlToMarkdown(html: string, fallbackText: string): string {
		Logger.debug('Using fallback HTML to Markdown conversion');

		// Simple regex to detect links
		const linkRegex = /<a[^>]*href=["']([^"']*)["'][^>]*>(.*?)<\/a>/i;
		const linkMatch = html.match(linkRegex);
		if (linkMatch) {
			const url = linkMatch[1];
			const text = linkMatch[2];
			Logger.debug('Detected link in HTML', { url, text });
			return `[${text}](${url})`;
		}

		// Simple regex to detect headings
		const headingRegex = /<h([1-6])[^>]*>(.*?)<\/h\1>/i;
		const headingMatch = html.match(headingRegex);
		if (headingMatch) {
			const level = parseInt(headingMatch[1]);
			const text = headingMatch[2];
			return '#'.repeat(level) + ' ' + text;
		}

		// Simple regex to detect tables
		const tableRegex = /<table[^>]*>(.*?)<\/table>/is;
		const tableMatch = html.match(tableRegex);
		if (tableMatch) {
			return this.convertTableToMarkdown(tableMatch[1]);
		}

		// If not a link, heading, or table, return the fallback text
		return fallbackText;
	}

	/**
	 * Convert HTML table to Markdown table
	 */
	private convertTableToMarkdown(tableHtml: string): string {
		Logger.debug('Converting HTML table to Markdown');
		const rows: string[][] = [];
		const rowRegex = /<tr[^>]*>(.*?)<\/tr>/gis;
		let rowMatch;

		while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
			const cells: string[] = [];
			const cellRegex = /<(?:th|td)[^>]*>(.*?)<\/(?:th|td)>/gis;
			let cellMatch;

			while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
				const cellText = cellMatch[1].replace(/<[^>]*>/g, '').trim(); // Remove any nested tags and trim
				cells.push(cellText);
			}

			if (cells.length > 0) {
				rows.push(cells);
			}
		}

		Logger.debug('Table conversion result', { rowCount: rows.length, columnCount: rows[0]?.length || 0 });

		if (rows.length === 0) {
			Logger.warn('No table rows found during conversion');
			return '';
		}

		if (rows.length === 1 && rows[0].length <= 1) {
			return rows[0][0] || '';
		}

		let markdown = '';

		// First row (headers)
		markdown += '| ' + rows[0].join(' | ') + ' |\n';

		// Separator row
		markdown += '| ' + rows[0].map(() => '---').join(' | ') + ' |\n';

		// Data rows
		for (let i = 1; i < rows.length; i++) {
			markdown += '| ' + rows[i].join(' | ') + ' |\n';
		}

		return markdown.trim();
	}
}

export function activate(context: vscode.ExtensionContext) {
	Logger.info('Paste Markdown extension is being activated');

	// Enable our provider in markdown files
	const selector: vscode.DocumentSelector = { language: 'markdown' };

	// Create provider instance
	const provider = new PasteMarkdownEditProvider();

	// Register our provider
	const registration = vscode.languages.registerDocumentPasteEditProvider(selector, provider, {
		// List out all kinds of edits that our provider may return
		providedPasteEditKinds: [
			PasteMarkdownEditProvider.markdownKind,
			PasteMarkdownEditProvider.imageKind,
		],

		// List out all mime types that our provider should be invoked for on paste
		pasteMimeTypes: ['text/plain', 'text/uri-list', 'files', 'text/markdown', 'image/*', 'audio/*', 'video/*', 'text/html'],
	});

	context.subscriptions.push(registration);
	Logger.info('Paste Markdown extension activated successfully');

	// Add command to show output channel
	const showOutputCommand = vscode.commands.registerCommand('pasteMarkdown.showOutput', () => {
		Logger.show();
	});
	context.subscriptions.push(showOutputCommand);
	Logger.info('Show output command registered');
}



function escapeMarkdownLinkPath(mdPath: string): string {
	if (needsBracketLink(mdPath)) {
		return '<' + mdPath.replaceAll('<', '\\<').replaceAll('>', '\\>') + '>';
	}

	return mdPath;
}

function needsBracketLink(mdPath: string): boolean {
	// Links with whitespace or control characters must be enclosed in brackets
	if (mdPath.startsWith('<') || /\s/.test(mdPath) || mdPath.charCodeAt(0) <= 31 || mdPath.charCodeAt(0) === 127) {
		return true;
	}

	// Check if the link has mis-matched parens
	if (!/[()]/.test(mdPath)) {
		return false;
	}

	let previousChar = '';
	let nestingCount = 0;
	for (const char of mdPath) {
		if (char === '(' && previousChar !== '\\') {
			nestingCount++;
		} else if (char === ')' && previousChar !== '\\') {
			nestingCount--;
		}

		if (nestingCount < 0) {
			return true;
		}
		previousChar = char;
	}

	return nestingCount > 0;
}
