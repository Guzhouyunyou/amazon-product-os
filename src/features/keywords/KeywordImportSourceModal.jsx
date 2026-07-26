import { FileSpreadsheet, Upload, X } from "lucide-react";

export default function KeywordImportSourceModal({ onChoose, onClose }) {
  return <div className="keyword-overlay" onMouseDown={onClose}><section className="keyword-confirm" onMouseDown={(event) => event.stopPropagation()}><header><div><p>导入关键词数据</p><h3>选择数据来源</h3></div><button className="icon-button" onClick={onClose}><X size={18} /></button></header><p>通用 CSV 沿用原有字段映射；卖家精灵 Excel 会创建可追溯的市场与竞品快照。</p><footer><button className="secondary" onClick={() => onChoose("csv")}><FileSpreadsheet size={16} />通用 CSV</button><button className="primary" onClick={() => onChoose("seller_sprite")}><Upload size={16} />卖家精灵 Reverse ASIN Excel</button></footer></section></div>;
}
