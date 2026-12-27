export type SetupStatusResponse = {
  modelReady: boolean;
  workspaceReady: boolean;
  compareToolsReady: boolean;
  providerId: string;
  model: string;
  destinations: string[];
  sampleWorkspacePath: string;
  sampleFiles: string[];
};

export type SetupProbeResponse = {
  ok: boolean;
  message: string;
};

export type SetupSampleWorkspaceResponse = {
  path: string;
  files: string[];
};
