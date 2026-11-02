export type GuardBindingInput = {
  route: { id?: string | number; _id?: string | number } | null;
  isGlobal: boolean;
  methods?: string[];
  appliesToAllRouteMethods?: boolean;
};
