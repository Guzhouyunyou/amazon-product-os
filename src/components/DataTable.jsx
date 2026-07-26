export default function DataTable({ rows = [], columns = [], labels = [], renderCell, onOpen, actionLabel = "编辑", empty = "暂无记录" }) {
  return (
    <div className="simple-table-wrap">
      <table className="simple-table">
        <thead><tr>{labels.map((label) => <th key={label}>{label}</th>)}{onOpen && <th>操作</th>}</tr></thead>
        <tbody>
          {rows.length ? rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => <td key={column}>{renderCell ? renderCell(row, column) : (row[column] ?? "—")}</td>)}
              {onOpen && <td><button className="table-edit" disabled={row.status === "rolled_back"} onClick={() => onOpen(row)}>{row.status === "rolled_back" ? "已回滚" : actionLabel}</button></td>}
            </tr>
          )) : <tr><td colSpan={labels.length + (onOpen ? 1 : 0)} className="table-empty">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
