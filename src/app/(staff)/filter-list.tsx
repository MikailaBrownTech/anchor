'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { matches } from '@/lib/search';

export type Item = {
  id: string | number;
  /** What the search box looks through. */
  search: string;
  /** Which filter buttons show this item. */
  tags?: string[];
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
  const inFilter = (item: Item, id: string) => id === 'all' || (item.tags ?? []).includes(id);
  const found = items.filter((i) => inFilter(i, filter) && matches(i.search, query));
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
            <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{rows}</tbody>
          </table>
        </div>
      ) : rows}
      {shown.length === 0 && <p className="muted" role="status">{items.length === 0 ? empty : 'Nothing matches.'}</p>}
    </div>
  );
}
