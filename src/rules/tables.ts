import TurndownService from "turndown";

// Type definitions
interface TurndownRule {
  filter: string | string[] | ((node: any) => boolean);
  replacement: (content: string, node?: any) => string;
}

interface AlignMap {
  [key: string]: string;
  left: string;
  right: string;
  center: string;
}

const indexOf: (searchElement: any, fromIndex?: number) => number = Array.prototype.indexOf;
const every: <T>(callbackfn: (value: T, index: number, array: T[]) => boolean, thisArg?: any) => boolean = Array.prototype.every;
const rules: { [key: string]: TurndownRule } = {};

rules.tableCell = {
  filter: ['th', 'td'],
  replacement: function (content: string, node: any): string {
    if (tableShouldBeSkipped(nodeParentTable(node))) return content;
    return cell(content, node);
  }
};

rules.tableRow = {
  filter: 'tr',
  replacement: function (content: string, node: any): string {
    const parentTable: any = nodeParentTable(node);
    if (tableShouldBeSkipped(parentTable)) return content;

    let borderCells: string = '';
    const alignMap: AlignMap = { left: ':--', right: '--:', center: ':-:' };

    if (isHeadingRow(node)) {
      const colCount: number = tableColCount(parentTable);
      for (let i = 0; i < colCount; i++) {
        const childNode: any = colCount >= node.childNodes.length ? null : node.childNodes[i];
        let border: string = '---';
        const align: string = childNode ? (childNode.getAttribute('align') || '').toLowerCase() : '';

        if (align && alignMap[align]) border = alignMap[align];

        if (childNode) {
          borderCells += cell(border, node.childNodes[i], null);
        } else {
          borderCells += cell(border, null, i);
        }
      }
    }
    return '\n' + content + (borderCells ? '\n' + borderCells : '');
  }
}

rules.table = {
  // Only convert tables with a heading row.
  // Tables with no heading row are kept using `keep` (see below).
  filter: function (node: any): boolean {
    return node.nodeName === 'TABLE';
  },

  replacement: function (content: string, node: any): string {
    if (tableShouldBeSkipped(node)) return content;

    // Ensure there are no blank lines
    content = content.replace(/\n+/g, '\n');

    // If table has no heading, add an empty one so as to get a valid Markdown table
    const lines: string[] = content.trim().split('\n');
    const secondLine: string = lines.length >= 2 ? lines[1] : '';
    const secondLineIsDivider: boolean = secondLine.indexOf('| ---') === 0;
    
    const columnCount: number = tableColCount(node);
    let emptyHeader: string = '';
    if (columnCount && !secondLineIsDivider) {
      emptyHeader = '|' + '     |'.repeat(columnCount) + '\n' + '|' + ' --- |'.repeat(columnCount);
    }

    return '\n\n' + emptyHeader + content + '\n\n';
  }
}

rules.tableSection = {
  filter: ['thead', 'tbody', 'tfoot'],
  replacement: function (content: string): string {
    return content;
  }
};

// A tr is a heading row if:
// - the parent is a THEAD
// - or if its the first child of the TABLE or the first TBODY (possibly
//   following a blank THEAD)
// - and every cell is a TH
function isHeadingRow(tr: any): boolean {
  const parentNode: any = tr.parentNode;
  return (
    parentNode.nodeName === 'THEAD' ||
    (
      parentNode.firstChild === tr &&
      (parentNode.nodeName === 'TABLE' || isFirstTbody(parentNode)) &&
      every.call(tr.childNodes, function (n: any) { return n.nodeName === 'TH'; })
    )
  );
}

function isFirstTbody(element: any): boolean {
  const previousSibling: any = element.previousSibling;
  return (
    element.nodeName === 'TBODY' && (
      !previousSibling ||
      (
        previousSibling.nodeName === 'THEAD' &&
        /^\s*$/i.test(previousSibling.textContent)
      )
    )
  );
}

function cell(content: string, node: any = null, index: number | null = null): string {
  if (index === null && node) {
    index = indexOf.call(node.parentNode.childNodes, node);
  }
  if (index === null) index = 0;
  
  let prefix: string = ' ';
  if (index === 0) prefix = '| ';
  let filteredContent: string = content.trim().replace(/\n\r/g, '<br>').replace(/\n/g, "<br>");
  filteredContent = filteredContent.replace(/\|+/g, '\\|');
  while (filteredContent.length < 3) filteredContent += ' ';
  if (node) filteredContent = handleColSpan(filteredContent, node, ' ');
  return prefix + filteredContent + ' |';
}

function nodeContainsTable(node: any): boolean {
  if (!node.childNodes) return false;

  for (let i = 0; i < node.childNodes.length; i++) {
    const child: any = node.childNodes[i];
    if (child.nodeName === 'TABLE') return true;
    if (nodeContainsTable(child)) return true;
  }
  return false;
}

// Various conditions under which a table should be skipped - i.e. each cell
// will be rendered one after the other as if they were paragraphs.
function tableShouldBeSkipped(tableNode: any): boolean {
  if (!tableNode) return true;
  if (!tableNode.rows) return true;
  if (tableNode.rows.length === 1 && tableNode.rows[0].childNodes.length <= 1) return true; // Table with only one cell
  if (nodeContainsTable(tableNode)) return true;
  return false;
}

function nodeParentTable(node: any): any | null {
  let parent: any = node.parentNode;
  while (parent && parent.nodeName !== 'TABLE') {
    parent = parent.parentNode;
    if (!parent) return null;
  }
  return parent;
}

function handleColSpan(content: string, node: any, emptyChar: string): string {
  const colspan: number = parseInt(node.getAttribute('colspan') || '1', 10);
  for (let i = 1; i < colspan; i++) {
    content += ' | ' + emptyChar.repeat(3);
  }
  return content;
}

function tableColCount(node: any): number {
  let maxColCount: number = 0;
  for (let i = 0; i < node.rows.length; i++) {
    const row: any = node.rows[i];
    const colCount: number = row.childNodes.length;
    if (colCount > maxColCount) maxColCount = colCount;
  }
  return maxColCount;
}

export default function tables(turndownService: TurndownService): void {
  turndownService.keep(function (node: any): boolean {
    return node.nodeName === 'TABLE';
  });
  for (const key in rules) turndownService.addRule(key, rules[key]);
}
