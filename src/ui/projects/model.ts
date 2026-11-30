import type {
    ManagedProject,
    ProjectAction,
    ProjectRemovalPreview,
} from "../../extensions/project-management-types";

export type ExistingProjectAction = Exclude<ProjectAction, "create">;

export type ProjectEditor =
    | { action: "create"; hostId: string; operationId: string }
    | {
          action: ExistingProjectAction;
          operationId: string;
          project: ManagedProject;
          preview?: ProjectRemovalPreview;
      };

const nativeStatus = {
    linked: "",
    unlinked: "原生目录尚未关联",
    ambiguous: "请选择要关联的原生项目",
    pending: "同步待确认",
};

export function projectStatus(item: ManagedProject) {
    return item.message || nativeStatus[item.native];
}

export function membership(label: string, count: number | null) {
    return count === null ? `${label}会话数量暂无法核对` : `${count} 个${label}会话`;
}

export function errorText(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}
