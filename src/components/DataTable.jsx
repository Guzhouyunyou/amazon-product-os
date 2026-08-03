import { useMemo, useState } from "react";
import { emptyTableCell, sortTableRows } from "./dataTableUtils";

export default function DataTable({
  rows = [], columns = [], labels = [], renderCell, onOpen, actionLabel = "编辑", empty = "暂无记录",
  rowKey = "id", onRowClick, rowActions, actionTitle = "操作", defaultSort, sort: controlledSort, onSort,
}) {
  const [internalSort, setInternalSort] = useState(defaultSort || null);
  const sort = controlledSort === undefined ? internalSort : controlledSort;
  const normalizedColumns = useMemo(() => columns.map((column, index) => typeof column === "string" ? { key: column, title: labels[index] || column } : column), [columns, labels]);
  const visibleRows = useMemo(() => sortTableRows(rows, normalizedColumns, sort), [normalizedColumns, rows, sort]);
  const changeSort = (column) => {
    if (!column.sortable) return;
    const next = sort?.key === column.key && sort.direction === "asc" ? { key: column.key, direction: "desc" } : { key: column.key, direction: "asc" };
    if (controlledSort === undefined) setInternalSort(next);
    onSort?.(next);
  };
  const actions = rowActions || (onOpen ? (row) => <button className="table-edit" disabled={row.status === "rolled_back"} onClick={(event) => { event.stopPropagation(); onOpen(row); }}>{row.status === "rolled_back" ? "已回滚" : actionLabel}</button> : null);
  return (
    <div className="simple-table-wrap" data-testid="data-table">
      <table className="simple-table">
        <thead><tr>{normalizedColumns.map((column) => <th key={column.key} className={`${column.align ? `table-align-${column.align}` : ""} ${column.sortable ? "table-sortable" : ""}`} style={column.width ? { width: column.width, minWidth: column.width } : undefined} onClick={() => changeSort(column)} aria-sort={sort?.key === column.key ? (sort.direction === "desc" ? "descending" : "ascending") : undefined}>{column.title}{column.sortable && <span className="table-sort-indicator">{sort?.key === column.key ? (sort.direction === "desc" ? "↓" : "↑") : "↕"}</span>}</th>)}{actions && <th>{actionTitle}</th>}</tr></thead>
        <tbody>
          {visibleRows.length ? visibleRows.map((row, index) => (
            <tr key={typeof rowKey === "function" ? rowKey(row, index) : row[rowKey] ?? index} onClick={() => onRowClick?.(row)} className={onRowClick ? "table-row-clickable" : ""}>
              {normalizedColumns.map((column) => <td key={column.key} className={column.align ? `table-align-${column.align}` : ""} style={column.width ? { width: column.width, minWidth: column.width } : undefined}>{column.render ? column.render(row, row[column.key]) : (renderCell ? renderCell(row, column.key) : emptyTableCell(row[column.key]))}</td>)}
              {actions && <td className="table-actions">{actions(row)}</td>}
            </tr>
          )) : <tr><td colSpan={normalizedColumns.length + (actions ? 1 : 0)} className="table-empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
