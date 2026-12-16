export type StudioUserRole = "company" | "professional" | "individual";

export type StudioMenuItem = {
  key: string;
  label: string;
  href: string;
  type?: "signout";
};

export type StudioMenuGroupName = "discover" | "my-account" | "manage" | "actions";

export type StudioMenuGroup = {
  key: StudioMenuGroupName;
  label: string;
  items: StudioMenuItem[];
};

export type SearchMenuConfig = {
  enabled: boolean;
};

export type ReferralsMenuConfig = {
  enabled: boolean;
};

export type DevelopmentMenuConfig = {
  enabled: boolean;
};

// Backward-compatible aliases for existing imports.
export type CoachingUserRole = StudioUserRole;
export type CoachingMenuItem = StudioMenuItem;

type MenuOptions = {
  basePath?: string;
  tenantId?: string;
  searchConfig?: SearchMenuConfig;
  referralsConfig?: ReferralsMenuConfig;
  developmentConfig?: DevelopmentMenuConfig;
};

type RoleLabels = {
  company: string;
  professional: string;
  individual: string;
};

// Default base path is now provided by callers (layouts); no hardcoded default
const getDefaultBasePath = () => "/coaching-studio"; // Fallback only

const DEFAULT_ROLE_LABELS: RoleLabels = {
  company: "Coaching Company",
  professional: "Coach",
  individual: "Learner",
};

function buildPath(basePath: string, suffix: string): string {
  return `${basePath}${suffix}`;
}

function getDiscoverGroup(basePath: string): StudioMenuGroup {
  return {
    key: "discover",
    label: "Discover",
    items: [
      { key: "search", label: "Search", href: buildPath(basePath, "/search") },
    ],
  };
}

function getCompanyMenu(basePath: string): StudioMenuGroup[] {
  return [
    getDiscoverGroup(basePath),
    {
      key: "my-account",
      label: "My Account",
      items: [
        { key: "dashboard", label: "Dashboard", href: buildPath(basePath, "/dashboard") },
        { key: "update-profile", label: "Profile", href: buildPath(basePath, "/profile") },
        { key: "manage-wallet", label: "Wallet", href: buildPath(basePath, "/manage-wallet") },
        { key: "manage-referrals", label: "References", href: buildPath(basePath, "/manage-referrals") },
      ],
    },
    {
      key: "manage",
      label: "Manage",
      items: [
        { key: "manage-users", label: "Users", href: buildPath(basePath, "/manage-users") },
        { key: "manage-resources", label: "Resources", href: buildPath(basePath, "/manage-resources") },
        { key: "manage-cohort", label: "Cohort", href: buildPath(basePath, "/manage-cohorts") },
      ],
    },
    {
      key: "actions",
      label: "Actions",
      items: [
        { key: "activities", label: "Activities", href: buildPath(basePath, "/activities") },
        { key: "development-plan", label: "Development Plan", href: buildPath(basePath, "/development-plan") },
        { key: "messages", label: "Messages", href: buildPath(basePath, "/messages") },
        { key: "sign-out", label: "Sign Out", href: "", type: "signout" as const },
      ],
    },
  ];
}

function getProfessionalMenu(basePath: string, tenantId?: string): StudioMenuGroup[] {
  return [
    getDiscoverGroup(basePath),
    {
      key: "my-account",
      label: "My Account",
      items: [
        { key: "dashboard", label: "Dashboard", href: buildPath(basePath, "/dashboard") },
        { key: "update-profile", label: "Profile", href: buildPath(basePath, "/profile") },
        { key: "manage-wallet", label: "Wallet", href: buildPath(basePath, "/manage-wallet") },
        { key: "manage-referrals", label: "References", href: buildPath(basePath, "/manage-referrals") },
      ],
    },
    {
      key: "manage",
      label: "Manage",
      items: [
        { key: "manage-users", label: "Users", href: buildPath(basePath, "/manage-users") },
        { key: "manage-resources", label: "Resources", href: buildPath(basePath, "/manage-resources") },
        { key: "manage-cohort", label: "Cohort", href: buildPath(basePath, "/manage-cohorts") },
      ],
    },
    {
      key: "actions",
      label: "Actions",
      items: [
        { key: "activities", label: "Activities", href: buildPath(basePath, "/activities") },
        { key: "development-plan", label: "Development Plan", href: buildPath(basePath, "/development-plan") },
        { key: "messages", label: "Messages", href: buildPath(basePath, "/messages") },
        ...(tenantId === "coaching-studio"
          ? [{ key: "promote-coach", label: "Promote Coach", href: buildPath(basePath, "/promote-coach") }]
          : []),
        { key: "sign-out", label: "Sign Out", href: "", type: "signout" as const },
      ],
    },
  ];
}

function getIndividualMenu(basePath: string): StudioMenuGroup[] {
  return [
    getDiscoverGroup(basePath),
    {
      key: "my-account",
      label: "My Account",
      items: [
        { key: "dashboard", label: "Dashboard", href: buildPath(basePath, "/dashboard") },
        { key: "update-profile", label: "Profile", href: buildPath(basePath, "/profile") },
        { key: "manage-wallet", label: "Wallet", href: buildPath(basePath, "/manage-wallet") },
        { key: "manage-referrals", label: "References", href: buildPath(basePath, "/manage-referrals") },
      ],
    },
    {
      key: "actions",
      label: "Actions",
      items: [
        { key: "view-all-activities", label: "View All Activities", href: buildPath(basePath, "/view-all-activities") },
        { key: "my-activities", label: "My activities", href: buildPath(basePath, "/my-activities") },
        { key: "development-plan", label: "Development Plan", href: buildPath(basePath, "/development-plan") },
        { key: "messages", label: "Messages", href: buildPath(basePath, "/messages") },
        { key: "sign-out", label: "Sign Out", href: "", type: "signout" as const },
      ],
    },
  ];
}

export function getRoleLabel(
  role: StudioUserRole | null,
  labels: RoleLabels = DEFAULT_ROLE_LABELS
): string {
  if (role === "company") return labels.company;
  if (role === "professional") return labels.professional;
  if (role === "individual") return labels.individual;
  return "Member";
}

export function getRoleMenuItems(
  role: StudioUserRole | null,
  options: MenuOptions = {}
): StudioMenuItem[] {
  return getRoleMenuGroups(role, options).flatMap((group) => group.items);
}

export function getRoleMenuGroups(
  role: StudioUserRole | null,
  options: MenuOptions = {}
): StudioMenuGroup[] {
  const basePath = options.basePath ?? getDefaultBasePath();
  const baseGroups =
    role === "company"
      ? getCompanyMenu(basePath)
      : role === "professional"
        ? getProfessionalMenu(basePath, options.tenantId)
        : getIndividualMenu(basePath);

  const searchEnabled = options.searchConfig?.enabled === true;
  const referralsEnabled = options.referralsConfig?.enabled ?? true;
  const developmentEnabled = options.developmentConfig?.enabled ?? false;

  const groupsAfterSearch = searchEnabled
    ? baseGroups
    : baseGroups
      .filter((group) => group.key !== "discover")
      .map((group) =>
        group.key === "actions"
          ? { ...group, items: group.items.filter((item) => item.key !== "messages") }
          : group
      );

  const groupsAfterDevelopment = developmentEnabled
    ? groupsAfterSearch
    : groupsAfterSearch.map((group) =>
        group.key === "actions"
          ? {
              ...group,
              items: group.items.filter((item) => item.key !== "development-plan"),
            }
          : group
      );

  if (referralsEnabled) {
    return groupsAfterDevelopment;
  }

  return groupsAfterDevelopment.map((group) =>
    group.key === "my-account"
      ? {
          ...group,
          items: group.items.filter((item) => item.key !== "manage-referrals"),
        }
      : group
  );
}
