export interface DelayConfig {
  min: number;
  max: number;
}

export interface PaginationLimits {
  /** Maximum number of unique products to collect before stopping (default: 1000). */
  maxProducts?: number;
  /** Maximum number of pagination requests before stopping (default: 500). */
  maxPages?: number;
}

export interface ProductInfoItem {
  asin: string;
  title: string;
  priceInfo: {
    priceToPay: { displayString: string };
    basicPrice: { displayString: string };
  };
  prime: boolean;
  customerReviewsSummary: {
    rating: number;
    count: number;
  };
  badgeType: string;
  detailPageLink: string;
  sortId: number[];
}

export interface ProductInfoListResponse {
  viewModels?: {
    PRODUCT_INFO_LIST?: ProductInfoItem[];
  };
  PRODUCT_INFO_LIST?: ProductInfoItem[];
  reachBottom?: boolean;
}
