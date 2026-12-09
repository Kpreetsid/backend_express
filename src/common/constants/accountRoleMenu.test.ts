import assert from "node:assert/strict";
import test from "node:test";
import { accountAccessService } from "@modules/users/services/account-access.service";
import { RoleManager } from "@modules/users/constants/account-role-menu.constant";
import { EXPERIENCE_PROFILES } from "./experience-profile.constant";

test("the CMMS Only template has independent CMMS and monitoring permissions", () => {
  const menu = RoleManager.getRoleMenu("cmms_only");
  assert.deepEqual(accountAccessService.validateRoleMenuShape(menu, "cmms_only"), []);
  assert.equal(RoleManager.detectRoleMenuProfile(menu), "cmms_only");
  assert.equal(menu.cmms.view, true);
  assert.equal(menu.pdm.view, false);
  assert.equal(menu.asset.view, true);
  assert.equal(menu.floor_map.view, true);
  assert.equal(menu.users.view, true);

  const monitoringParents = {
    asset_condition_monitoring: "master_asset",
    asset_signal_analysis: "master_asset",
    asset_energy_analysis: "master_asset",
    asset_performance: "master_asset",
    floor_map_health: "master_dashboard",
    analysis_feature_settings: "master_admin_panel"
  };

  for (const [key, parent] of Object.entries(monitoringParents)) {
    assert.deepEqual(menu[key], { level: 1, parent, view: false });
    assert.equal(menu[parent].view, true);
  }

  menu.asset_energy_analysis.view = true;
  assert.equal(RoleManager.getRoleMenu("cmms_only").asset_energy_analysis.view, false);
});

test("registered profiles retain their existing templates and fallback", () => {
  assert.deepEqual(EXPERIENCE_PROFILES, ["standard_account", "oem", "cmms_only"]);
  const standard = RoleManager.getRoleMenu("standard_account");
  const oem = RoleManager.getRoleMenu("oem");

  assert.equal(standard.master_admin_panel.view, true);
  assert.equal(oem.master_admin_panel.view, false);
  assert.equal(standard.oem_report.view, false);
  assert.equal(oem.oem_report.view, true);
  assert.equal(RoleManager.detectRoleMenuProfile(standard), "standard_account");
  assert.equal(RoleManager.detectRoleMenuProfile(oem), "oem");
  assert.deepEqual(RoleManager.getRoleMenu(), standard);
  assert.deepEqual(RoleManager.getRoleMenu("unknown"), standard);
});
