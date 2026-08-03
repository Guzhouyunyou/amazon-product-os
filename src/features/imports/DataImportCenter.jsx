import Papa from "papaparse";
import { AlertTriangle, FileUp, RotateCcw, UploadCloud } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { requestJson } from "../../lib/http";
import DataTable from "../../components/DataTable";

const fields = [
  ["period_start", "开始日期 *"], ["period_end", "结束日期 *"], ["units", "销量 *"], ["revenue", "销售额 *"],
  ["profit", "利润"], ["profit_margin", "利润率"], ["ad_spend", "广告花费"], ["acos", "ACoS"], ["tacos", "TACoS"],
  ["sessions", "Sessions"], ["cvr", "CVR"], ["return_rate", "退货率"], ["available_inventory", "可售库存"],
  ["stock_days", "库存天数"], ["expected_stockout_date", "预计断货日期"], ["currency", "币种"],
  ["marketplace", "站点"], ["store", "店铺"], ["sku", "SKU"], ["asin", "ASIN"],
];
const batchColumns = [
  { key: "id", title: "批次", width: 68, sortable: true, render: (row) => `#${row.id}` }, { key: "source_system", title: "来源", width: 100 },
  { key: "report_type", title: "报告", width: 105 }, { key: "file_name", title: "文件", width: 220 },
  { key: "period_start", title: "开始", width: 108, sortable: true }, { key: "period_end", title: "结束", width: 108, sortable: true },
  { key: "status", title: "状态", width: 80 }, { key: "created_rows", title: "新增", align: "right", width: 68, sortable: true },
  { key: "updated_rows", title: "更新", align: "right", width: 68, sortable: true }, { key: "failed_rows", title: "失败", align: "right", width: 68, sortable: true },
  { key: "completed_at", title: "完成时间", width: 156, sortable: true },
];
const countLabels = { total: "总行数", valid: "有效行", invalid: "错误行", create: "待新增", update: "待更新", duplicate: "重复行" };

async function fileHash(file) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export default function DataImportCenter({ products, activeProductId, onRefresh, notify, onConfirmRollback }) {
  const [source, setSource] = useState("领星经营报告");
  const [productId, setProductId] = useState(String(activeProductId || products[0]?.id || ""));
  const [fileData, setFileData] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [batches, setBatches] = useState([]);
  const [overwrite, setOverwrite] = useState(false);
  const [batchSource, setBatchSource] = useState("");
  const [batchStatus, setBatchStatus] = useState("");
  const [batchDate, setBatchDate] = useState("");
  const loadBatches = async () => {
    try { setBatches((await requestJson("/api/import-batches?limit=50")).batches); }
    catch (error) { notify(error.message); }
  };
  useEffect(() => { loadBatches(); }, []);
  const selectedProduct = products.find((product) => String(product.id) === productId);
  const parseFile = async (file) => {
    if (!file) return;
    if (source !== "领星经营报告") return notify("首版仅实现领星经营报告导入；其他来源为规划入口。");
    const hash = await fileHash(file);
    Papa.parse(file, {
      header: true, skipEmptyLines: "greedy",
      complete: async (result) => {
        const headers = (result.meta.fields || []).map((header) => String(header).replace(/^\uFEFF/, "").trim());
        const payload = { productId: Number(productId), fileName: file.name, fileHash: hash, headers, rows: result.data };
        setFileData(payload);
        try {
          const next = await requestJson("/api/imports/lingxing/operations/preview", { method: "POST", body: payload });
          setPreview(next); setMapping(next.mapping); notify(`已解析 ${next.counts.total} 行，等待确认字段映射。`);
        } catch (error) { notify(error.message); }
      },
      error: () => notify("CSV 解析失败，请检查文件编码与格式。"),
    });
  };
  const rerunPreview = async (nextMapping = mapping) => {
    if (!fileData) return;
    try { const next = await requestJson("/api/imports/lingxing/operations/preview", { method: "POST", body: { ...fileData, mapping: nextMapping } }); setPreview(next); setMapping(next.mapping); }
    catch (error) { notify(error.message); }
  };
  const commit = async () => {
    try {
      const result = await requestJson("/api/imports/lingxing/operations/commit", { method: "POST", body: { ...fileData, mapping, overwriteExisting: overwrite } });
      notify(`批次 #${result.batchId} 已导入：新增 ${result.createdRows}，更新 ${result.updatedRows}，失败 ${result.failedRows}。`);
      setPreview(null); setFileData(null); setOverwrite(false); await loadBatches(); await onRefresh();
    } catch (error) { notify(error.message); }
  };
  const visibleBatches = useMemo(() => batches.filter((batch) => (!productId || String(batch.product_id) === productId)
    && (!batchSource || batch.source_system === batchSource)
    && (!batchStatus || batch.status === batchStatus)
    && (!batchDate || String(batch.completed_at || batch.created_at || "").slice(0, 10) === batchDate)), [batches, productId, batchSource, batchStatus, batchDate]);
  return (
    <section className="module-page import-center">
      <header className="module-header"><div><p>External Data Intake</p><h1>数据接入</h1><span>外部数据以只读快照进入决策系统；修正通过回滚与重新导入完成。</span></div></header>
      <div className="import-source-tabs">{["领星经营报告", "卖家精灵关键词", "Keepa 研究数据"].map((item) => <button key={item} className={source === item ? "active" : ""} onClick={() => { setSource(item); setPreview(null); setFileData(null); }}>{item}<small>{item === "领星经营报告" ? "已实现" : "规划中"}</small></button>)}</div>
      <div className="import-layout">
        <section className="panel-card"><div className="panel-title"><div><h2>导入新批次</h2><span>CSV 不执行公式，仅解析文本值</span></div></div>
          <div className="import-form"><label>关联产品项目<select value={productId} onChange={(event) => { setProductId(event.target.value); setPreview(null); }}>{products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label><label className={`import-dropzone ${source !== "领星经营报告" ? "disabled" : ""}`}><UploadCloud size={25}/><b>{source === "领星经营报告" ? "选择领星经营 CSV" : "该来源尚未开放"}</b><small>文件将关联：{selectedProduct?.name || "未选择产品"}</small><input type="file" accept=".csv,text/csv" disabled={source !== "领星经营报告" || !productId} onChange={(event) => parseFile(event.target.files?.[0])}/></label></div>
          {preview && <div className="import-preview-panel"><div className="import-counts">{Object.entries(preview.counts).map(([key, count]) => <span key={key}>{countLabels[key] || key}<b>{count}</b></span>)}</div>{preview.duplicate && <p className="import-warning"><AlertTriangle size={14}/>该文件哈希已存在，提交会被阻止。</p>}<h3>字段映射</h3><div className="import-mapping-grid">{fields.map(([field, label]) => <label key={field}>{label}<select value={mapping[field] || ""} onChange={(event) => setMapping({ ...mapping, [field]: event.target.value })}><option value="">不映射</option>{fileData.headers.map((header) => <option key={header}>{header}</option>)}</select></label>)}</div>
            <div className="import-preview-actions"><button className="secondary" onClick={() => rerunPreview()}>重新校验</button></div>
            {preview.preview?.length > 0 && <div className="import-raw-preview"><h3>前 10 行预览</h3><DataTable rows={preview.preview.slice(0, 10)} columns={Object.keys(preview.preview[0]).slice(0, 8).map((key) => ({ key, title: key, width: 130 }))} empty="暂无可预览数据"/></div>}
            {preview.counts.update > 0 && <label className="overwrite-check"><input type="checkbox" checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)}/>覆盖同期间快照，并保存覆盖前版本用于一键回滚</label>}
            {preview.errors.length > 0 && <div className="import-errors">{preview.errors.slice(0, 8).map((error, index) => <p key={index}>第 {error.row} 行：{error.message}</p>)}</div>}
            <div className="import-preview-actions"><button className="secondary" onClick={() => { setPreview(null); setFileData(null); }}>取消</button><button className="primary" disabled={preview.requiredMissing.length > 0 || preview.duplicate} onClick={commit}><FileUp size={15}/>确认导入</button></div>
          </div>}
        </section>
        <section className="panel-card import-guide"><div className="panel-title"><div><h2>数据边界</h2><span>领星为经营执行权威</span></div></div><ul><li>必填：开始日期、结束日期、销量、销售额。</li><li>金额按币种分开存储，不做跨币种求和。</li><li>快照不能在前端直接编辑。</li><li>重复文件哈希会被阻止。</li><li>覆盖同期间数据会保留回滚版本。</li></ul></section>
      </div>
      <section className="panel-card batch-history"><div className="panel-title"><div><h2>导入批次历史</h2><span>{visibleBatches.length} 个批次</span></div></div><div className="task-filter-bar"><select value={batchSource} onChange={(event) => setBatchSource(event.target.value)}><option value="">全部来源</option>{[...new Set(batches.map((batch) => batch.source_system).filter(Boolean))].map((item) => <option key={item}>{item}</option>)}</select><select value={batchStatus} onChange={(event) => setBatchStatus(event.target.value)}><option value="">全部状态</option>{[...new Set(batches.map((batch) => batch.status).filter(Boolean))].map((item) => <option key={item}>{item}</option>)}</select><label>完成日期<input type="date" value={batchDate} onChange={(event) => setBatchDate(event.target.value)}/></label></div><DataTable rows={visibleBatches} columns={batchColumns} defaultSort={{ key: "completed_at", direction: "desc" }} actionLabel="回滚" onOpen={(batch) => batch.status !== "rolled_back" && onConfirmRollback(batch, async () => { try { const result = await requestJson(`/api/import-batches/${batch.id}/rollback`, { method: "POST", body: {} }); notify(`批次 #${batch.id} 已回滚：删除 ${result.deleted}，恢复 ${result.restored}。`); await loadBatches(); await onRefresh(); } catch (error) { notify(error.message); } })} empty="暂无导入批次"/></section>
    </section>
  );
}
