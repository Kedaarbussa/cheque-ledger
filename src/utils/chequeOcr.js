const MONTH_MAP = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    sept: '09',
    oct: '10',
    nov: '11',
    dec: '12'
};

/**
 * Dynamically load Tesseract.js v5 from CDN on demand so initial page load has 0 OCR weight.
 */
export function loadTesseract() {
    return new Promise((resolve, reject) => {
        if (window.Tesseract) {
            resolve(window.Tesseract);
            return;
        }
        const existingScript = document.querySelector('script[data-tesseract-cdn="true"]');
        if (existingScript) {
            existingScript.addEventListener('load', () => resolve(window.Tesseract));
            existingScript.addEventListener('error', reject);
            return;
        }
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
        script.dataset.tesseractCdn = 'true';
        script.onload = () => resolve(window.Tesseract);
        script.onerror = (err) => reject(err);
        document.head.appendChild(script);
    });
}

/**
 * Upscale and enhance contrast on an offscreen canvas for crisp OCR of small spreadsheet fonts.
 */
export function preprocessImageForOcr(file) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(3, Math.max(2, Math.ceil(1600 / Math.max(img.width, 1))));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);

                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

                // Boost contrast in grayscale to sharpen dark text against faint grid lines
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const data = imageData.data;
                const contrast = 1.45;
                const intercept = 128 * (1 - contrast);

                for (let i = 0; i < data.length; i += 4) {
                    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                    const enhanced = Math.max(0, Math.min(255, gray * contrast + intercept));
                    data[i] = enhanced;
                    data[i + 1] = enhanced;
                    data[i + 2] = enhanced;
                }
                ctx.putImageData(imageData, 0, 0);

                canvas.toBlob(
                    (blob) => {
                        URL.revokeObjectURL(objectUrl);
                        if (blob) {
                            resolve(blob);
                        } else {
                            reject(new Error('Failed to create preprocessed image blob'));
                        }
                    },
                    'image/png'
                );
            } catch (err) {
                URL.revokeObjectURL(objectUrl);
                reject(err);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Failed to load image for OCR preprocessing'));
        };
        img.src = objectUrl;
    });
}

/**
 * Parse a date token like "06-Dec", "06 Dec 2026", "06/12/2026", or "2026-12-06" into YYYY-MM-DD.
 */
function parseDateToken(line, defaultYear) {
    // 1. DD-MMM or DD MMM (optional 20xx year, or 2-digit year separated by - or /)
    const dmmMatch = line.match(
        /\b(\d{1,2})[\s\-/]+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)(?:[\s\-/]+(20\d{2})|[\-/](\d{2}))?(?![,.\d])\b/i
    );
    if (dmmMatch) {
        const day = parseInt(dmmMatch[1], 10);
        const month = MONTH_MAP[dmmMatch[2].toLowerCase()];
        let year = defaultYear;
        if (dmmMatch[3]) {
            year = parseInt(dmmMatch[3], 10);
        } else if (dmmMatch[4]) {
            year = 2000 + parseInt(dmmMatch[4], 10);
        }
        if (day >= 1 && day <= 31 && month) {
            return {
                isoDate: `${year}-${month}-${String(day).padStart(2, '0')}`,
                matchedText: dmmMatch[0]
            };
        }
    }

    // 2. DD/MM/YYYY or DD-MM-YYYY
    const numericDateMatch = line.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
    if (numericDateMatch) {
        const day = parseInt(numericDateMatch[1], 10);
        const month = parseInt(numericDateMatch[2], 10);
        const rawYear = parseInt(numericDateMatch[3], 10);
        const year = numericDateMatch[3].length === 2 ? 2000 + rawYear : rawYear;
        if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
            return {
                isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
                matchedText: numericDateMatch[0]
            };
        }
    }

    // 3. YYYY-MM-DD
    const isoMatch = line.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (isoMatch) {
        return {
            isoDate: isoMatch[0],
            matchedText: isoMatch[0]
        };
    }

    return null;
}

/**
 * Clean monetary string and parse positive numeric amount.
 */
function normalizeAmountString(rawNumeric) {
    let cleaned = String(rawNumeric || '').trim();

    // Strip currency symbols / prefixes (₹, Rs., INR, ¥, €, £, $)
    cleaned = cleaned.replace(/^(?:[₹¥€£$]|Rs\.?|INR)\s*/i, '').trim();

    // If decimal dot was misread as a comma (e.g., 32,615,00 -> 32,615.00)
    if (!cleaned.includes('.') && /,\d{3},\d{2}$/.test(cleaned)) {
        cleaned = cleaned.replace(/,(\d{2})$/, '.$1');
    }

    const numeric = parseFloat(cleaned.replace(/,/g, ''));
    return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

/**
 * Check if a cell looks like a formatted amount (currency symbol, commas, or decimals).
 */
function parseAmountCell(cell) {
    const trimmed = cell.trim();
    if (!trimmed) return null;
    if (!/^(?:[₹¥€£$]|Rs\.?|INR)?\s*[\d,]+(?:\.\d{1,2})?\s*$/i.test(trimmed)) {
        return null;
    }
    return normalizeAmountString(trimmed);
}

/**
 * Parse tab-separated Excel / Google Sheets clipboard text into structured rows.
 * Supports any column order and optional header rows.
 */
export function parseExcelClipboardText(text, defaultYear = new Date().getFullYear()) {
    const rawLines = (text || '')
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0);

    if (rawLines.length === 0) return [];

    // If not tab-separated, fall back to general table text parser
    const hasTabs = rawLines.some((l) => l.includes('\t'));
    if (!hasTabs) {
        return parseTableOcrText(text, defaultYear);
    }

    const matrix = rawLines.map((line) =>
        line.split('\t').map((cell) => cell.trim().replace(/^"(.*)"$/, '$1').trim())
    );

    // Detect & skip optional header row
    const headerKeywords = /^(date|txn\s*date|cheque\s*date|amount|amt|cheque\s*no\.?|chq\s*no\.?|cheque\s*number|payee|party|name|particulars|description)$/i;
    let startIndex = 0;
    const firstRowHeaderHits = matrix[0].filter((c) => headerKeywords.test(c)).length;

    let colMap = {};
    if (firstRowHeaderHits >= 2) {
        startIndex = 1;
        matrix[0].forEach((header, idx) => {
            if (/date/i.test(header)) colMap.date = idx;
            else if (/amount|amt/i.test(header)) colMap.amount = idx;
            else if (/cheque|chq/i.test(header)) colMap.chequeNo = idx;
            else if (/payee|party|name|particulars|description/i.test(header)) colMap.payee = idx;
        });
    }

    const dataRows = matrix.slice(startIndex);
    if (dataRows.length === 0) return [];

    const maxCols = Math.max(...dataRows.map((r) => r.length));

    // Infer any unmapped columns by scoring column contents across rows
    const stats = Array.from({ length: maxCols }, () => ({
        nonEmpty: 0,
        dateHits: 0,
        formattedAmountHits: 0,
        plainIntHits: 0,
        textHits: 0
    }));

    for (const row of dataRows) {
        row.forEach((cell, idx) => {
            if (!cell) return;
            stats[idx].nonEmpty++;
            if (parseDateToken(cell, defaultYear)) {
                stats[idx].dateHits++;
            } else if (/^(?:[₹¥€£$]|Rs\.?|INR)?\s*[\d]{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?$|^(?:[₹¥€£$]|Rs\.?|INR)\s*[\d]+(?:\.\d{1,2})?$|^\d+\.\d{2}$/i.test(cell)) {
                stats[idx].formattedAmountHits++;
            } else if (/^\d{3,8}$/.test(cell)) {
                stats[idx].plainIntHits++;
            } else if (/[A-Za-z]/.test(cell)) {
                stats[idx].textHits++;
            }
        });
    }

    const usedCols = new Set(Object.values(colMap));
    const pickBestCol = (scoreKey, minHits = 1) => {
        let bestIdx = -1;
        let bestScore = 0;
        for (let i = 0; i < maxCols; i++) {
            if (usedCols.has(i)) continue;
            if (stats[i][scoreKey] >= minHits && stats[i][scoreKey] > bestScore) {
                bestScore = stats[i][scoreKey];
                bestIdx = i;
            }
        }
        if (bestIdx !== -1) usedCols.add(bestIdx);
        return bestIdx;
    };

    if (colMap.date === undefined) colMap.date = pickBestCol('dateHits');
    if (colMap.amount === undefined) colMap.amount = pickBestCol('formattedAmountHits');
    if (colMap.chequeNo === undefined) colMap.chequeNo = pickBestCol('plainIntHits');
    // If amount column still unassigned (e.g. plain numbers without ₹ or commas), check remaining numeric col
    if (colMap.amount === undefined || colMap.amount === -1) {
        for (let i = 0; i < maxCols; i++) {
            if (!usedCols.has(i) && dataRows.some((r) => parseAmountCell(r[i] || '') !== null)) {
                colMap.amount = i;
                usedCols.add(i);
                break;
            }
        }
    }
    if (colMap.payee === undefined) colMap.payee = pickBestCol('textHits');

    const fallbackDate = `${defaultYear}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
    const parsedRows = [];

    for (const row of dataRows) {
        const dateCell = colMap.date !== -1 ? (row[colMap.date] || '') : '';
        const amountCell = colMap.amount !== -1 ? (row[colMap.amount] || '') : '';
        const chequeCell = colMap.chequeNo !== -1 ? (row[colMap.chequeNo] || '') : '';
        const payeeCell = colMap.payee !== -1 ? (row[colMap.payee] || '') : '';

        const dateObj = parseDateToken(dateCell, defaultYear);
        const amountVal = parseAmountCell(amountCell);
        const chequeNo = chequeCell.trim();
        const payee = payeeCell.replace(/\s+/g, ' ').trim();

        if (amountVal !== null && (dateObj || chequeNo || payee.length >= 2)) {
            parsedRows.push({
                date: dateObj ? dateObj.isoDate : fallbackDate,
                amount: String(Math.round(amountVal * 100) / 100),
                chequeNo,
                payee
            });
        }
    }

    return parsedRows;
}

/**
 * Parse HTML <table> copied from Excel / Google Sheets / web pages into rows.
 */
export function parseHtmlTableClipboard(html, defaultYear = new Date().getFullYear()) {
    if (!html || !/<tr[\s>]/i.test(html)) return [];
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const trs = Array.from(doc.querySelectorAll('tr'));
    const tsvLines = trs
        .map((tr) =>
            Array.from(tr.querySelectorAll('td, th'))
                .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
                .join('\t')
        )
        .filter((line) => line.replace(/\t/g, '').trim().length > 0);
    if (tsvLines.length === 0) return [];
    return parseExcelClipboardText(tsvLines.join('\n'), defaultYear);
}

/**
 * Parse OCR text from a multi-row cheque spreadsheet/table into candidate transaction rows.
 */
export function parseTableOcrText(text, defaultYear = new Date().getFullYear()) {
    const lines = (text || '')
        .split(/\r?\n/)
        .map((line) => line.replace(/[|[\]{}]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean);

    const parsedRows = [];

    for (const line of lines) {
        let working = line;

        // 1. Extract Date
        const dateResult = parseDateToken(working, defaultYear);
        if (dateResult) {
            working = working.replace(dateResult.matchedText, ' ').replace(/\s+/g, ' ').trim();
        }

        // 2. Extract Amount (currency prefix, comma-separated number, or decimal number)
        let amountValue = null;
        const amountMatch = working.match(
            /(?:^|\s)(?:[₹¥€£$*?\\/]|Rs\.?|INR|[A-Za-z](?=\d))?\s*([\d]{1,3}(?:,\d{2,3})+(?:[.,]\d{1,2})?|\d+\.\d{2})\b/i
        );
        if (amountMatch) {
            amountValue = normalizeAmountString(amountMatch[1]);
            working = working.replace(amountMatch[0], ' ').replace(/\s+/g, ' ').trim();
        }

        // 3. Extract Cheque Number (3 to 8 digits standing alone)
        let chequeNo = '';
        const chequeMatch = working.match(/\b(\d{3,8})\b/);
        if (chequeMatch) {
            chequeNo = chequeMatch[1];
            working = working.replace(chequeMatch[0], ' ').replace(/\s+/g, ' ').trim();
        }

        // 4. Remaining text is Payee (strip stray leading/trailing punctuation)
        const payee = working
            .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.)]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim();

        // Keep row if it looks like a real entry (has amount + at least date, chequeNo, or payee)
        if (amountValue !== null && (dateResult || chequeNo || payee.length >= 2)) {
            parsedRows.push({
                date: dateResult ? dateResult.isoDate : `${defaultYear}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`,
                amount: String(Math.round(amountValue * 100) / 100),
                chequeNo,
                payee
            });
        }
    }

    return parsedRows;
}
