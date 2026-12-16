export const EXPERIENCE_PROFILES = ["standard_account", "oem", "cmms_only"] as const;

export type ExperienceProfile = typeof EXPERIENCE_PROFILES[number];

export const normalizeExperienceProfile = (value: unknown): ExperienceProfile => {
  return value === "oem" || value === "cmms_only" ? value : "standard_account";
};

export const isOemExperienceProfile = (value: unknown): boolean => {
  return normalizeExperienceProfile(value) === "oem";
};
