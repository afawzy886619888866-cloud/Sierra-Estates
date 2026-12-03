export interface LocationTreeNode {
  id: string;
  name: string;
  unitCount: number;
  count?: number;
  children: Record<string, LocationTreeNode>;
}

export interface CategoryTreeNode {
  id: string;
  name: string;
  unitCount: number;
  count?: number;
  children: Record<string, CategoryTreeNode>;
}
