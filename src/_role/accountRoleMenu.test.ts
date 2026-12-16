import assert from "node:assert/strict";
import test from "node:test";
import { accountAccessService } from "./accountAccess.service";
import { RoleManager } from "./accountRoleMenu";
import { EXPERIENCE_PROFILES } from "./experienceProfile";

test("the CMMS Only template has independent CMMS and monitoring permissions", () => {
  const menu = RoleManager.getRoleMenu("cmms_only");
  assert.deepEqual(accountAccessService.validateRoleMenuShape(menu, "cmms_only"), []);
  assert.equal(Object.keys(menu).length, 66);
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

  assert.equal(Object.keys(standard).length, 14);
  assert.ok(Object.values(standard).every(permission => permission.level === 0 && permission.view));
  assert.deepEqual(oem, { ...standard, master_admin_panel: { level: 0, view: false } });
  assert.deepEqual(RoleManager.getRoleMenu(), standard);
  assert.deepEqual(RoleManager.getRoleMenu("unknown"), standard);
});
