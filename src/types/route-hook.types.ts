export type RouteHookType = 'pre' | 'post';

export type RouteHookTarget = {
  routeId: string | number;
  methods: string[];
  globalRulesAckKey?: string;
  knowledgeAckKey?: string;
};

export type CreateRouteHookInput = RouteHookTarget & {
  name: string;
  sourceCode?: string;
  sourceFile?: string;
  sourceResourceUri?: string;
  scriptLanguage?: 'javascript' | 'typescript';
  priority?: number;
  isEnabled?: boolean;
};

export type AttachRouteHookInput = RouteHookTarget & {
  hookType: RouteHookType;
  hookId: string | number;
  mode?: 'merge' | 'replace';
};
