export interface ProductVariant {
  size: string;
  color: string;
  stock: number;
}

export interface Product {
  id?: string;
  name: string;
  code: string;
  barcode: string;
  cost: number;
  costUsd?: number;
  list: number;
  listUsd?: number;
  stock: number;
  photo?: string;
  catName: string;
  description?: string;
  model?: string;
  color?: string;
  productOptions?: { optionId: string; price: number }[];
  variants?: ProductVariant[];
}

export interface SaleItem {
  productId: string;
  name: string;
  qty: number;
  price: number;
  cost?: number;
}

export interface Sale {
  id?: string;
  customer: string;
  items: SaleItem[];
  total: number;
  date: unknown;
  status: 'completed' | 'pending' | 'cancelled';
  note?: string;
  discountRate?: number;
  by?: string;
  irsaliye?: 'pending' | 'completed' | 'none';
  shippingCost?: number;
  saticiId?: string;
  saticiName?: string;
}

export interface StockMove {
  id?: string;
  productId: string;
  productName: string;
  type: 'in' | 'out';
  qty: number;
  note: string;
  by?: string;
  date: unknown;
}

export type ProductionOrderStatus = 'new' | 'confirmed' | 'production' | 'quality' | 'ready' | 'shipped';

export interface ProductionOrderItem {
  productId: string;
  productName: string;
  photo?: string;
  qty: number;
  actualQty?: number;
  printOption?: string;
  printCost?: number;
}

export interface ProductionOrder {
  id?: string;
  orderNo: string;
  customer: string;
  firmName?: string;
  items: ProductionOrderItem[];
  totalAmount: number;
  paidAmount: number;
  saleAmount?: number;
  kdvRate?: number;
  shippingCost?: number;
  saticiId?: string;
  saticiName?: string;
  status: ProductionOrderStatus;
  note?: string;
  createdBy: string;
  createdAt: unknown;
  confirmedAt?: unknown;
  productionAt?: unknown;
  qualityAt?: unknown;
  readyAt?: unknown;
  shippedAt?: unknown;
  assignedTo?: string;
}

export type OnlinePaymentMethod = 'kapida' | 'nakit' | 'havale';

export interface OnlineSale {
  id?: string;
  date: unknown;
  productName: string;
  productId?: string;
  buyerName: string;
  paymentMethod: OnlinePaymentMethod;
  shippingCost: number;
  codCommission?: number;
  kdvRate: number;
  baseAmount: number;
  kdvAmount: number;
  total: number;
  note?: string;
  by?: string;
  trackingNo?: string;
  saticiId?: string;
  saticiName?: string;
}

export interface OfferItem {
  productId: string;
  name: string;
  qty: number;
  listPrice: number;
  cost: number;
  discountRate: number;
  finalPrice: number;
  photo?: string;
}

export interface Offer {
  id?: string;
  no: string;
  customer: string;
  by: string;
  approvedBy?: string;
  items: OfferItem[];
  total: number;
  status: 'pending' | 'approved' | 'rejected';
  date: unknown;
  discountEnabled: boolean;
  discountRate?: number;
  showSubtotal?: boolean;
  note?: string;
}

export interface Category {
  id?: string;
  name: string;
  prefix: string;
  desc: string;
}

export interface AppUser {
  id?: string;
  name: string;
  email: string;
  role: 'admin' | 'mudur' | 'atolye' | 'sales';
  uid: string;
  active: boolean;
}

export interface Task {
  id?: string;
  title: string;
  description: string;
  assignedTo: string;
  assignedToName: string;
  price: number;        // toplam hakediş (qty × unitPrice)
  qty?: number;         // adet
  unitPrice?: number;   // birim fiyat
  showPriceToWorkshop: boolean;
  status: 'todo' | 'in_progress' | 'done';
  category: string;
  createdBy: string;
  createdByName: string;
  createdAt: unknown;
  startedAt: unknown;
  completedAt: unknown;
  dueDate?: string;
  note: string;
  paid?: boolean;
  paidAt?: unknown;
  productionOrderId?: string;
  productionOrderNo?: string;
}

export interface Payment {
  id?: string;
  workerId: string;
  workerName: string;
  amount: number;
  note?: string;
  date: unknown;
  createdBy: string;
  received?: boolean;
  receivedAt?: unknown;
}

export interface HakedisPayment {
  id?: string;
  amount: number;
  month: string; // "2026-01" formatında
  saticiId: string;
  saticiName: string;
  note?: string;
  by: string;
  date: unknown;
}

export type PermissionKey =
  | 'products' | 'stock' | 'sales' | 'offers'
  | 'categories' | 'users' | 'settings' | 'tasks' | 'my-tasks' | 'fason' | 'atolye' | 'payment'
  | 'production-order-delete';

export interface Permissions {
  admin: PermissionKey[];
  atolye: PermissionKey[];
  sales: PermissionKey[];
}

export interface DiscountTier {
  qty: number;
  rate: number;
}

export interface ProductOption {
  id: string;
  name: string;
  price: number;
}

export interface MainSettings {
  firmName: string;
  firmAddress: string;
  firmPhone: string;
  firmEmail: string;
  offerTerms: string;
  bankInfo: string;
  invoiceInfo: string;
  discounts: DiscountTier[];
  options: ProductOption[];
  prepaymentRate?: number;
}
