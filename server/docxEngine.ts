import JSZip from "jszip";
import {
  DOMParser,
  XMLSerializer,
  type Document as XmlDocument,
  type Element as XmlElement,
} from "@xmldom/xmldom";
import type { ComparisonItem, DocumentParagraphNode } from "../src/types.ts";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

export interface ParsedDocxStructure {
  paragraphs: DocumentParagraphNode[];
  tableCount: number;
  headerFooterCount: number;
  imageCount: number;
  pageEstimate: number;
  fullText: string;
  warnings: string[];
}

function getElementsByTag(parent: XmlDocument | XmlElement, tagName: string): XmlElement[] {
  const list = parent.getElementsByTagNameNS(W_NS, tagName);
  const out: XmlElement[] = [];
  for (let i = 0; i < list.length; i++) {
    const node = list.item(i);
    if (node) out.push(node as XmlElement);
  }
  if (out.length === 0) {
    const fallback = parent.getElementsByTagName(`w:${tagName}`);
    for (let i = 0; i < fallback.length; i++) {
      const node = fallback.item(i);
      if (node) out.push(node as XmlElement);
    }
  }
  return out;
}

function getDirectChildrenByTag(parent: XmlElement, localName: string): XmlElement[] {
  const out: XmlElement[] = [];
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children.item(i);
    if (
      child &&
      child.nodeType === 1 &&
      ((child as XmlElement).localName === localName ||
        (child as XmlElement).tagName === `w:${localName}`)
    ) {
      out.push(child as XmlElement);
    }
  }
  return out;
}

function isParagraphHeading(p: XmlElement, text: string): boolean {
  const pPr = getDirectChildrenByTag(p, "pPr")[0];
  if (pPr) {
    const pStyle = getDirectChildrenByTag(pPr, "pStyle")[0];
    if (pStyle) {
      const val =
        pStyle.getAttributeNS(W_NS, "val") || pStyle.getAttribute("w:val") || "";
      if (/heading|title|subtitle|toc/i.test(val)) return true;
    }
    const outlineLvl = getDirectChildrenByTag(pPr, "outlineLvl")[0];
    if (outlineLvl) return true;
  }
  const trimmed = text.trim();
  if (
    trimmed.length > 0 &&
    trimmed.length < 110 &&
    /^(I|II|III|IV|V|VI|VII|VIII|IX|X|A|B|C|D|\d+)\.\s+[A-ZÀ-Ỹ]/.test(trimmed)
  ) {
    return true;
  }
  if (/^(Hoạt động|Bài|Tiết|Chủ đề|Phần)\s+\d+/i.test(trimmed) && trimmed.length < 120) {
    return true;
  }
  return false;
}

interface TextSegment {
  run: XmlElement;
  node: XmlElement | null; // <w:t> node (null for tab/br virtual char)
  kind: "text" | "tab" | "br";
  start: number;
  end: number;
  value: string;
}

function extractParagraphSegments(p: XmlElement): { text: string; segments: TextSegment[] } {
  const segments: TextSegment[] = [];
  let text = "";

  const walkRunContainer = (container: XmlElement) => {
    const children = container.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children.item(i);
      if (!child || child.nodeType !== 1) continue;
      const el = child as XmlElement;
      const local = el.localName || el.tagName.replace(/^w:/, "");
      if (local === "r") {
        const rChildren = el.childNodes;
        for (let j = 0; j < rChildren.length; j++) {
          const rc = rChildren.item(j);
          if (!rc || rc.nodeType !== 1) continue;
          const rEl = rc as XmlElement;
          const rLocal = rEl.localName || rEl.tagName.replace(/^w:/, "");
          if (rLocal === "t") {
            const val = rEl.textContent ?? "";
            if (val.length > 0) {
              const start = text.length;
              text += val;
              segments.push({
                run: el,
                node: rEl,
                kind: "text",
                start,
                end: text.length,
                value: val,
              });
            }
          } else if (rLocal === "tab") {
            const start = text.length;
            text += "\t";
            segments.push({
              run: el,
              node: null,
              kind: "tab",
              start,
              end: text.length,
              value: "\t",
            });
          } else if (rLocal === "br" || rLocal === "cr") {
            const start = text.length;
            text += "\n";
            segments.push({
              run: el,
              node: null,
              kind: "br",
              start,
              end: text.length,
              value: "\n",
            });
          }
        }
      } else if (
        local === "hyperlink" ||
        local === "ins" ||
        local === "smartTag" ||
        local === "sdtContent" ||
        local === "fldSimple"
      ) {
        walkRunContainer(el);
      } else if (local === "sdt") {
        const sdtContents = getDirectChildrenByTag(el, "sdtContent");
        sdtContents.forEach(walkRunContainer);
      }
    }
  };

  walkRunContainer(p);
  return { text, segments };
}

function getParagraphText(p: XmlElement): string {
  return extractParagraphSegments(p).text;
}

function getCellTextPreview(tc: XmlElement): string {
  const ps = getDirectChildrenByTag(tc, "p");
  return ps
    .map((p) => getParagraphText(p).trim())
    .filter(Boolean)
    .join(" / ")
    .slice(0, 48);
}

/**
 * Parse a .docx buffer preserving exact XML node addresses for in-place patching later.
 */
export async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocxStructure> {
  const zip = await JSZip.loadAsync(buffer);
  const warnings: string[] = [];

  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error(
      "Tệp DOCX không hợp lệ hoặc bị hỏng (không tìm thấy word/document.xml)."
    );
  }

  const fileNames = Object.keys(zip.files);
  const headerFooterFiles = fileNames
    .filter((f) => /^word\/(header|footer)\d+\.xml$/i.test(f))
    .sort();
  const imageFiles = fileNames.filter((f) => /^word\/media\//i.test(f));

  const xmlParts = ["word/document.xml", ...headerFooterFiles];
  const paragraphs: DocumentParagraphNode[] = [];
  let tableCount = 0;

  for (const partName of xmlParts) {
    const file = zip.file(partName);
    if (!file) continue;
    const xmlStr = await file.async("string");
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");

    const isHeader = /header/i.test(partName);
    const isFooter = /footer/i.test(partName);
    const partLabel = isHeader ? "Header" : isFooter ? "Footer" : "Nội dung";

    const rootContainer =
      partName === "word/document.xml"
        ? getElementsByTag(doc, "body")[0] || doc.documentElement
        : doc.documentElement;

    let currentHeading = isHeader
      ? "Tiêu đề trang (Header)"
      : isFooter
        ? "Chân trang (Footer)"
        : "Phần mở đầu giáo án";
    let topPIdx = 0;
    let localTableIdx = 0;

    const walkBlockContainer = (
      container: XmlElement,
      prefix: string,
      nestedTableInfo?: {
        tableIndex: number;
        rowIndex: number;
        colIndex: number;
        colHeader?: string;
      }
    ) => {
      const children = container.childNodes;
      let pCounter = 0;
      for (let i = 0; i < children.length; i++) {
        const node = children.item(i);
        if (!node || node.nodeType !== 1) continue;
        const el = node as XmlElement;
        const local = el.localName || el.tagName.replace(/^w:/, "");

        if (local === "p") {
          const text = getParagraphText(el);
          const trimmed = text.trim();
          const nodeId = nestedTableInfo
            ? `${prefix}-p${pCounter}`
            : `${prefix}-p${topPIdx}`;
          if (!nestedTableInfo) topPIdx++;
          pCounter++;

          const headingFlag = !nestedTableInfo && isParagraphHeading(el, trimmed);
          if (headingFlag && trimmed) {
            currentHeading = trimmed.slice(0, 90);
          }

          if (trimmed.length > 0) {
            const loc = nestedTableInfo
              ? `${partLabel} · Bảng ${nestedTableInfo.tableIndex + 1} · Hàng ${nestedTableInfo.rowIndex + 1} · Cột ${nestedTableInfo.colIndex + 1}${
                  nestedTableInfo.colHeader ? ` (${nestedTableInfo.colHeader})` : ""
                }`
              : `${partLabel} · ${currentHeading} · Đoạn ${topPIdx}`;

            paragraphs.push({
              nodeId,
              xmlPart: partName,
              locationLabel: loc,
              sectionHeading: currentHeading,
              tableInfo: nestedTableInfo,
              isHeading: headingFlag,
              text,
            });
          }
        } else if (local === "tbl") {
          const thisTableIdx = localTableIdx++;
          if (partName === "word/document.xml") tableCount++;

          const rows = getDirectChildrenByTag(el, "tr");
          const colHeaders: string[] = [];
          if (rows.length > 0) {
            const firstCells = getDirectChildrenByTag(rows[0], "tc");
            firstCells.forEach((cell) => colHeaders.push(getCellTextPreview(cell)));
          }

          rows.forEach((tr, rIdx) => {
            const cells = getDirectChildrenByTag(tr, "tc");
            cells.forEach((tc, cIdx) => {
              const cellPrefix = `${prefix}-t${thisTableIdx}-r${rIdx}-c${cIdx}`;
              const headerHint = rIdx > 0 ? colHeaders[cIdx] : undefined;
              walkBlockContainer(tc, cellPrefix, {
                tableIndex: thisTableIdx,
                rowIndex: rIdx,
                colIndex: cIdx,
                colHeader: headerHint,
              });
            });
          });
        } else if (local === "sdt") {
          const sdtContents = getDirectChildrenByTag(el, "sdtContent");
          sdtContents.forEach((sc, scIdx) =>
            walkBlockContainer(sc, `${prefix}-s${scIdx}`, nestedTableInfo)
          );
        }
      }
    };

    const partPrefix =
      partName === "word/document.xml"
        ? "body"
        : partName.replace(/^word\/|\.xml$/gi, "");
    if (rootContainer) {
      walkBlockContainer(rootContainer, partPrefix);
    }
  }

  const fullText = paragraphs.map((p) => p.text).join("\n");
  const pageEstimate = Math.max(1, Math.round(fullText.length / 1900));

  if (paragraphs.length === 0) {
    warnings.push(
      "Không tìm thấy văn bản đọc được trong tệp DOCX. Tệp có thể chỉ chứa hình ảnh scan."
    );
  }

  return {
    paragraphs,
    tableCount,
    headerFooterCount: headerFooterFiles.length,
    imageCount: imageFiles.length,
    pageEstimate,
    fullText,
    warnings,
  };
}

/**
 * Find the exact DOM <w:p> element matching nodeId produced by parseDocxBuffer.
 */
function buildNodeMapForPart(doc: XmlDocument, partName: string): Map<string, XmlElement> {
  const map = new Map<string, XmlElement>();
  const rootContainer =
    partName === "word/document.xml"
      ? getElementsByTag(doc, "body")[0] || doc.documentElement
      : doc.documentElement;

  let topPIdx = 0;
  let localTableIdx = 0;

  const walk = (container: XmlElement, prefix: string, inTable: boolean) => {
    const children = container.childNodes;
    let pCounter = 0;
    for (let i = 0; i < children.length; i++) {
      const node = children.item(i);
      if (!node || node.nodeType !== 1) continue;
      const el = node as XmlElement;
      const local = el.localName || el.tagName.replace(/^w:/, "");
      if (local === "p") {
        const nodeId = inTable ? `${prefix}-p${pCounter}` : `${prefix}-p${topPIdx}`;
        if (!inTable) topPIdx++;
        pCounter++;
        map.set(nodeId, el);
      } else if (local === "tbl") {
        const thisTableIdx = localTableIdx++;
        const rows = getDirectChildrenByTag(el, "tr");
        rows.forEach((tr, rIdx) => {
          const cells = getDirectChildrenByTag(tr, "tc");
          cells.forEach((tc, cIdx) => {
            walk(tc, `${prefix}-t${thisTableIdx}-r${rIdx}-c${cIdx}`, true);
          });
        });
      } else if (local === "sdt") {
        const sdtContents = getDirectChildrenByTag(el, "sdtContent");
        sdtContents.forEach((sc, scIdx) => walk(sc, `${prefix}-s${scIdx}`, inTable));
      }
    }
  };

  const partPrefix =
    partName === "word/document.xml"
      ? "body"
      : partName.replace(/^word\/|\.xml$/gi, "");
  if (rootContainer) {
    walk(rootContainer, partPrefix, false);
  }
  return map;
}

function setPreserveSpace(tEl: XmlElement, text: string) {
  if (/^\s|\s$|\s{2,}/.test(text)) {
    tEl.setAttributeNS(XML_NS, "xml:space", "preserve");
  }
}

function cloneRPrWithStyling(
  doc: XmlDocument,
  sourceRun: XmlElement,
  options: { colorHex?: string; strike?: boolean; bold?: boolean; highlightShd?: string }
): XmlElement {
  const existingRPr = getDirectChildrenByTag(sourceRun, "rPr")[0];
  const newRPr = existingRPr
    ? (existingRPr.cloneNode(true) as XmlElement)
    : doc.createElementNS(W_NS, "w:rPr");

  const removeTags = (tag: string) => {
    getDirectChildrenByTag(newRPr, tag).forEach((el) => newRPr.removeChild(el));
  };

  if (options.colorHex) {
    removeTags("color");
    const color = doc.createElementNS(W_NS, "w:color");
    color.setAttribute("w:val", options.colorHex);
    newRPr.appendChild(color);
  }
  if (options.strike) {
    removeTags("strike");
    const strike = doc.createElementNS(W_NS, "w:strike");
    newRPr.appendChild(strike);
  }
  if (options.bold) {
    removeTags("b");
    const b = doc.createElementNS(W_NS, "w:b");
    newRPr.appendChild(b);
  }
  if (options.highlightShd) {
    removeTags("shd");
    removeTags("highlight");
    const shd = doc.createElementNS(W_NS, "w:shd");
    shd.setAttribute("w:val", "clear");
    shd.setAttribute("w:color", "auto");
    shd.setAttribute("w:fill", options.highlightShd);
    newRPr.appendChild(shd);
  }

  return newRPr;
}

function makeStyledRun(
  doc: XmlDocument,
  sourceRun: XmlElement,
  text: string,
  styling?: { colorHex?: string; strike?: boolean; bold?: boolean; highlightShd?: string }
): XmlElement {
  const r = doc.createElementNS(W_NS, "w:r");
  if (styling) {
    r.appendChild(cloneRPrWithStyling(doc, sourceRun, styling));
  } else {
    const existingRPr = getDirectChildrenByTag(sourceRun, "rPr")[0];
    if (existingRPr) {
      r.appendChild(existingRPr.cloneNode(true));
    }
  }
  const t = doc.createElementNS(W_NS, "w:t");
  setPreserveSpace(t, text);
  t.appendChild(doc.createTextNode(text));
  r.appendChild(t);
  return r;
}

function replaceTextInParagraphClean(
  p: XmlElement,
  oldSnippet: string,
  newSnippet: string
): boolean {
  const { text, segments } = extractParagraphSegments(p);
  const idx = text.indexOf(oldSnippet);
  if (idx === -1) return false;
  const endIdx = idx + oldSnippet.length;

  let replaced = false;
  for (const seg of segments) {
    if (seg.end <= idx || seg.start >= endIdx) continue;
    if (seg.kind !== "text" || !seg.node) continue;

    const overlapStart = Math.max(0, idx - seg.start);
    const overlapEnd = Math.min(seg.value.length, endIdx - seg.start);
    const before = seg.value.slice(0, overlapStart);
    const after = seg.value.slice(overlapEnd);

    const updated = replaced ? before + after : before + newSnippet + after;
    replaced = true;
    seg.node.textContent = updated;
    setPreserveSpace(seg.node, updated);
  }

  return replaced;
}

function replaceTextInParagraphTracked(
  doc: XmlDocument,
  p: XmlElement,
  oldSnippet: string,
  newSnippet: string
): boolean {
  const { text, segments } = extractParagraphSegments(p);
  const idx = text.indexOf(oldSnippet);
  if (idx === -1) return false;
  const endIdx = idx + oldSnippet.length;

  const overlapping = segments.filter(
    (s) => s.end > idx && s.start < endIdx && s.kind === "text" && s.node
  );
  if (overlapping.length === 0) return false;

  const firstSeg = overlapping[0];
  const lastSeg = overlapping[overlapping.length - 1];

  const beforeText = firstSeg.value.slice(0, Math.max(0, idx - firstSeg.start));
  const afterText = lastSeg.value.slice(Math.min(lastSeg.value.length, endIdx - lastSeg.start));

  const firstRun = firstSeg.run;
  const parentOfFirstRun = firstRun.parentNode;
  if (!parentOfFirstRun) return false;

  const insertionNodes: XmlElement[] = [];
  if (beforeText.length > 0) {
    insertionNodes.push(makeStyledRun(doc, firstRun, beforeText));
  }
  insertionNodes.push(
    makeStyledRun(doc, firstRun, oldSnippet, {
      colorHex: "B91C1C",
      strike: true,
      highlightShd: "FEE2E2",
    })
  );
  insertionNodes.push(makeStyledRun(doc, firstRun, " "));
  insertionNodes.push(
    makeStyledRun(doc, firstRun, newSnippet, {
      colorHex: "15803D",
      bold: true,
      highlightShd: "DCFCE7",
    })
  );
  if (afterText.length > 0) {
    insertionNodes.push(makeStyledRun(doc, lastSeg.run, afterText));
  }

  // Insert replacement runs right before firstRun
  for (const node of insertionNodes) {
    parentOfFirstRun.insertBefore(node, firstRun);
  }

  // Trim or remove overlapping <w:t> nodes safely
  for (const seg of overlapping) {
    if (!seg.node) continue;
    const isFirst = seg === firstSeg;
    const isLast = seg === lastSeg;
    if (isFirst && isLast) {
      if (seg.run.parentNode) seg.run.parentNode.removeChild(seg.run);
    } else if (isFirst) {
      // Check if run has other non-removed text nodes; easiest safe removal of node
      if (seg.node.parentNode) seg.node.parentNode.removeChild(seg.node);
      if (getDirectChildrenByTag(seg.run, "t").length === 0 && seg.run.parentNode) {
        seg.run.parentNode.removeChild(seg.run);
      }
    } else if (isLast) {
      if (seg.node.parentNode) seg.node.parentNode.removeChild(seg.node);
      if (getDirectChildrenByTag(seg.run, "t").length === 0 && seg.run.parentNode) {
        seg.run.parentNode.removeChild(seg.run);
      }
    } else {
      if (seg.node.parentNode) seg.node.parentNode.removeChild(seg.node);
      if (getDirectChildrenByTag(seg.run, "t").length === 0 && seg.run.parentNode) {
        seg.run.parentNode.removeChild(seg.run);
      }
    }
  }

  return true;
}

function markUnverifiedInParagraphTracked(
  doc: XmlDocument,
  p: XmlElement,
  oldSnippet: string
): boolean {
  const { text, segments } = extractParagraphSegments(p);
  const idx = text.indexOf(oldSnippet);
  if (idx === -1) return false;
  const endIdx = idx + oldSnippet.length;

  const overlapping = segments.filter(
    (s) => s.end > idx && s.start < endIdx && s.kind === "text" && s.node
  );
  if (overlapping.length === 0) return false;

  const firstSeg = overlapping[0];
  const lastSeg = overlapping[overlapping.length - 1];
  const beforeText = firstSeg.value.slice(0, Math.max(0, idx - firstSeg.start));
  const afterText = lastSeg.value.slice(Math.min(lastSeg.value.length, endIdx - lastSeg.start));

  const parent = firstSeg.run.parentNode;
  if (!parent) return false;

  if (beforeText) {
    parent.insertBefore(makeStyledRun(doc, firstSeg.run, beforeText), firstSeg.run);
  }
  parent.insertBefore(
    makeStyledRun(doc, firstSeg.run, oldSnippet, {
      colorHex: "92400E",
      highlightShd: "FEF3C7",
    }),
    firstSeg.run
  );
  parent.insertBefore(
    makeStyledRun(doc, firstSeg.run, " [CHƯA CÓ CĂN CỨ CẬP NHẬT]", {
      colorHex: "92400E",
      bold: true,
      highlightShd: "FEF3C7",
    }),
    firstSeg.run
  );
  if (afterText) {
    parent.insertBefore(makeStyledRun(doc, lastSeg.run, afterText), firstSeg.run);
  }

  for (const seg of overlapping) {
    if (seg.node && seg.node.parentNode) seg.node.parentNode.removeChild(seg.node);
    if (getDirectChildrenByTag(seg.run, "t").length === 0 && seg.run.parentNode) {
      seg.run.parentNode.removeChild(seg.run);
    }
  }
  return true;
}

/**
 * Patch an original .docx Buffer strictly in-place, preserving 100% of styles,
 * fonts, sizes, margins, A4 page setup, headers, footers, tables, borders, and images.
 */
export async function patchDocxBuffer(
  originalBuffer: Buffer,
  changes: ComparisonItem[],
  mode: "clean" | "tracked"
): Promise<{ buffer: Buffer; appliedCount: number; skippedCount: number }> {
  const zip = await JSZip.loadAsync(originalBuffer);
  const byPart = new Map<string, ComparisonItem[]>();

  for (const item of changes) {
    const isApprovedUpdate =
      (item.decision === "accepted" || item.decision === "edited") &&
      item.status !== "unchanged" &&
      item.status !== "unverified";
    const isTrackedUnverified = mode === "tracked" && item.status === "unverified";
    if (!isApprovedUpdate && !isTrackedUnverified) continue;

    const list = byPart.get(item.xmlPart) ?? [];
    list.push(item);
    byPart.set(item.xmlPart, list);
  }

  let appliedCount = 0;
  let skippedCount = 0;
  const serializer = new XMLSerializer();

  for (const [partName, partChanges] of byPart.entries()) {
    const file = zip.file(partName);
    if (!file) {
      skippedCount += partChanges.length;
      continue;
    }

    const xmlStr = await file.async("string");
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
    const nodeMap = buildNodeMapForPart(doc, partName);

    // Sort longest snippet first to avoid partial shadowing inside same paragraph
    const sorted = [...partChanges].sort(
      (a, b) => b.oldSnippet.length - a.oldSnippet.length
    );

    for (const item of sorted) {
      const p = nodeMap.get(item.nodeId);
      if (!p) {
        skippedCount++;
        continue;
      }

      const targetNew = (item.teacherEditedSnippet ?? item.newSnippet).trim();
      if (item.status === "unverified" && mode === "tracked") {
        const ok = markUnverifiedInParagraphTracked(doc, p, item.oldSnippet);
        if (!ok) skippedCount++;
        continue;
      }

      if (!item.oldSnippet || !targetNew || item.oldSnippet === targetNew) {
        skippedCount++;
        continue;
      }

      const ok =
        mode === "clean"
          ? replaceTextInParagraphClean(p, item.oldSnippet, targetNew)
          : replaceTextInParagraphTracked(doc, p, item.oldSnippet, targetNew);

      if (ok) {
        appliedCount++;
      } else {
        skippedCount++;
      }
    }

    const updatedXml = serializer.serializeToString(doc);
    zip.file(partName, updatedXml);
  }

  const out = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  return { buffer: out, appliedCount, skippedCount };
}
