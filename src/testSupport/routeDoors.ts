/** Test support: the routes of the running application, read from the application itself, so a route added later is tried without a list. */
export interface Door { method: string; path: string }
interface Layer { name: string; route?: { path: string | string[]; methods: Record<string, boolean> }; regexp: RegExp & { fast_slash?: boolean }; handle: { stack: Layer[] } }

function doorsIn(stack: Layer[], prefix = ''): Door[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const { path, methods } = layer.route;
      return [path].flat().flatMap((p) => Object.keys(methods).map((m) => ({ method: m.toUpperCase(), path: prefix + (p === '/' ? '' : p) })));
    }
    if (layer.name !== 'router') return [];
    const mounted = layer.regexp.fast_slash ? '' : layer.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
    return doorsIn(layer.handle.stack, prefix + mounted);
  });
}

/** Every route of an Express 4 application, with the path it is mounted on. */
export function doorsOf(app: unknown): Door[] {
  return doorsIn((app as { _router: { stack: Layer[] } })._router.stack);
}

/** The words of an answer: a workbook is read, not searched as bytes. */
export async function readableAnswer(type: string, bytes: Buffer): Promise<string> {
  if (!/spreadsheetml/.test(type)) return bytes.toString('utf8');
  const xlsx = await import('xlsx');
  const book = xlsx.read(bytes, { type: 'buffer' });
  return book.SheetNames.map((name) => xlsx.utils.sheet_to_csv(book.Sheets[name])).join('\n');
}
