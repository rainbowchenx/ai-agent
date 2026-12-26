export type MemoryTreeNodeKind = "dir" | "file" | "unknown";

export type MemoryTreeNode = {
  uri: string;
  name: string;
  kind: MemoryTreeNodeKind;
  preview?: string;
};

export type MemoryTreeView = {
  uri: string;
  nodes: MemoryTreeNode[];
};

export type MemoryItemView = {
  uri: string;
  content: string;
  contentType?: "text" | "markdown";
};

export type MemorySearchHit = {
  uri?: string;
  title: string;
  snippet: string;
  score?: number;
};

export type MemorySearchView = {
  query: string;
  hits: MemorySearchHit[];
  source: "find" | "search" | "empty" | "error";
};

export type MemoryDeleteResult = {
  ok: true;
  uri: string;
};

export type MemoryErrorBody = {
  ok: false;
  reason: string;
};
