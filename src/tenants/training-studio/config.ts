import { TenantConfig } from "@/types/tenant";

export const config: TenantConfig = {
  id: "training-studio",
  name: "Training Studio",
  domain: "training-studio.in",
  redirectDomains: ["trainingstudio.in"],
  platform: {
    name: "StudioVerse",
  },
  branding: {
    appDisplayName: "Training Studio",
    appSubtitle: "StudioVerse Platform",
    faviconPath: "/tenants/training-studio/logo.png",
  },
  pageMeta: {
    defaultTitle: "Training Studio",
    defaultDescription: "Training Studio powered by StudioVerse.",
  },
  legal: {
    privacyPolicyPath: "/training-studio/privacy-policy",
  },
  roles: {
    superAdmin: "Super Admin",
    company: "Training Company",
    professional: "Trainer",
    individual: "Learner",
  },
  labels: {
    program: "Program",
    session: "Session",
    assessment: "Assessment",
  },
  features: {
    assessments: true,
    events: true,
    aiCoach: false,
  },
  theme: {
    primaryColor: "#1a56db",
    logo: "/tenants/training-studio/logo.png",
  },
  botConfig: {
    visible: true,
    studioBotEnabled: true,
    professionalBotEnabled: true,
    personaName: "Training Assistant",
    personaAvatar: "/tenants/training-studio/bot.png",
    messageCap: 5,
  },
  landingContent: {
    sections: {
      programs: true,
      tools: true,
      events: true,
    },
    carouselItemLimits: {
      programs: 8,
      tools: 8,
      events: 8,
    },
    displayLabels: {
      programs: "Programs",
      tools: "Assessments",
      events: "Events",
    },
    sectionIntros: {
      programs: "Structured learning programmes delivered by experienced trainers.",
      tools: "Validated assessments to diagnose capability and guide learning plans.",
      events: "Live workshops, webinars, and learning experiences.",
    },
    heroImages: {
      programs: "/tenants/training-studio/hero1.png",
      tools: "/tenants/training-studio/hero2.png",
      events: "/tenants/training-studio/hero3.png",
    },
  },
};