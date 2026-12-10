'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { matches } from '@/lib/search';

export type Item = {
  id: string | number;
  /** What the search box looks through. */
  search: string;
  /** Which filter buttons show this item. */
  tags?: string[];
  /** What each column sorts by, keyed by the column heading. Dates are milliseconds. A column with no value here is not sortable. */
  sort?: Record<string, string | number | null | undefined>;
  node: ReactNode;
};

type Props = {
  items: Item[];
  /** Names the search box, such as "Search people". */
  label: string;
  filters?: { id: string; label: string }[];
  initial?: string;
  /** Column headings. With them each node is a table row; without them each node is a block. */
  columns?: string[];
  /** Shown when there are no items at all. */
  empty: string;
  /** How many to show before anything is typed. A search always shows every match. */
  limit?: number;
};

/** A search box and filter buttons over rows the server has already drawn. */
export function FilterList({ items, label, filters, initial = 'all', columns, empty, limit }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(initial);
  const [order, setOrder] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const inFilter = (item: Item, id: string) => id === 'all' || (item.tags ?? []).includes(id);
  const sortable = new Set((columns ?? []).filter((c) => c && items.some((i) => i.sort?.[c] != null)));
  const filtered = items.filter((i) => inFilter(i, filter) && matches(i.search, query));
  // Blanks go last either way, so "no date" never crowds out the dates. Ties keep the order the page gave.
  const found = order
    ? filtered.map((item, n) => ({ item, n })).sort((a, b) => {
      const x = a.item.sort?.[order.col];
      const y = b.item.sort?.[order.col];
      if (x == null || y == null) return x == null && y == null ? a.n - b.n : x == null ? 1 : -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
      return c * order.dir || a.n - b.n;
    }).map((r) => r.item)
    : filtered;
  const pick = (col: string) => setOrder((o) => (o?.col !== col ? { col, dir: 1 } : o.dir === 1 ? { col, dir: -1 } : null));
  const shown = limit && !query.trim() ? found.slice(0, limit) : found;
  const rows = shown.map((i) => <Fragment key={i.id}>{i.node}</Fragment>);

  return (
    <div>
      <div className="toolbar">
        <div className="search">
          <Search aria-hidden size={18} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={label} aria-label={label} />
        </div>
        {filters && (
          <div className="chips" role="group" aria-label="Filter">
            {[{ id: 'all', label: 'All' }, ...filters].map((f) => (
              <button key={f.id} type="button" className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label} ({items.filter((i) => inFilter(i, f.id)).length})
              </button>
            ))}
          </div>
        )}
      </div>
      {columns && shown.length > 0 ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {columns.map((c) => {
                  if (!sortable.has(c)) return <th key={c}>{c}</th>;
                  const on = order?.col === c;
                  const Icon = !on ? ArrowUpDown : order.dir === 1 ? ArrowUp : ArrowDown;
                  return (
                    <th key={c} aria-sort={!on ? 'none' : order.dir === 1 ? 'ascending' : 'descending'}>
                      <button type="button" className="sorthead" onClick={() => pick(c)} title={`Sort by ${c.toLowerCase()}`}>{c} <Icon aria-hidden size={13} /></button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
        </div>
      ) : rows}
      {shown.length === 0 && <p className="muted" role="status">{items.length === 0 ? empty : 'Nothing matches.'}</p>}
    </div>
  );
}
