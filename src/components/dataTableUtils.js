export const emptyTableCell = (value) => value === null || value === undefined || value === "" ? "—" : value;

export function compareTableValues(left, right) {
  if (left === null || left === undefined || left === "") return 1;
  if (right === null || right === undefined || right === "") return -1;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && String(left).trim() !== "" && String(right).trim() !== "") return leftNumber - rightNumber;
  return String(left).localeCompare(String(right), "zh-CN", { numeric: true });
}

export function sortTableRows(rows, columns, sort) {
  if (!sort?.key) return rows;
  const column = columns.find((item) => item.key === sort.key);
  if (!column) return rows;
  const direction = sort.direction === "desc" ? -1 : 1;
  return [...rows].sort((left, right) => {
    const leftValue = column.sortValue ? column.sortValue(left) : left[column.key];
    const rightValue = column.sortValue ? column.sortValue(right) : right[column.key];
    const leftMissing = leftValue === null || leftValue === undefined || leftValue === "";
    const rightMissing = rightValue === null || rightValue === undefined || rightValue === "";
    if (leftMissing || rightMissing) return leftMissing === rightMissing ? 0 : (leftMissing ? 1 : -1);
    return direction * compareTableValues(leftValue, rightValue);
  });
}
