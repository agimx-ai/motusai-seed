export type ParsedPasswordCsvRecord = {
  origin: string;
  url: string;
  label: string;
  username: string;
  password: string;
};

export type PasswordCsvParseResult = {
  records: ParsedPasswordCsvRecord[];
  skippedCount: number;
};

function parseCsvRows(raw: string): string[][] {
  const text = raw.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim().length > 0));
}

export function normalizeHttpOrigin(rawUrl: string): { origin: string; url: string; host: string } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return {
      origin: parsed.origin.toLowerCase(),
      url: parsed.toString(),
      host: parsed.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

function findColumnIndex(headers: string[], candidates: readonly string[]): number {
  for (const name of candidates) {
    const idx = headers.indexOf(name);
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Parses standard browser password export CSV files (Chrome, Edge, Safari/Apple Passwords,
 * Firefox, 1Password, Bitwarden). Never logs or throws credential values.
 */
export function parsePasswordCsv(content: string): PasswordCsvParseResult {
  const rows = parseCsvRows(content);
  if (rows.length < 2) {
    return { records: [], skippedCount: 0 };
  }

  const headers = rows[0]!.map((cell) => cell.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const urlCol = findColumnIndex(headers, ['url', 'login_uri', 'website', 'origin', 'hostname', 'site', '网址']);
  const userCol = findColumnIndex(headers, ['username', 'login_username', 'user', 'email', 'account', '用户名', '账号']);
  const passCol = findColumnIndex(headers, ['password', 'login_password', 'pass', '密码']);
  const nameCol = findColumnIndex(headers, ['name', 'title', 'label', '名称', '标题']);

  if (urlCol < 0 || passCol < 0) {
    throw new Error('无法识别该 CSV 文件的列格式，请确认它是浏览器官方导出的密码 CSV（需包含 url 与 password 列）。');
  }

  const records: ParsedPasswordCsvRecord[] = [];
  let skippedCount = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i]!;
    const rawUrl = (cells[urlCol] ?? '').trim();
    const username = userCol >= 0 ? (cells[userCol] ?? '').trim() : '';
    const password = (cells[passCol] ?? '').trim();
    const rawLabel = nameCol >= 0 ? (cells[nameCol] ?? '').trim() : '';

    if (!rawUrl || !password) {
      skippedCount += 1;
      continue;
    }

    const normalized = normalizeHttpOrigin(rawUrl);
    if (!normalized) {
      skippedCount += 1;
      continue;
    }

    records.push({
      origin: normalized.origin,
      url: normalized.url,
      label: rawLabel || normalized.host,
      username,
      password,
    });
  }

  return { records, skippedCount };
}
