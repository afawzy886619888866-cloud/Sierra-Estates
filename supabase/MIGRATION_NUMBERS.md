# Migration numbers — the ledger

One row per migration number. A new migration adds its row in the same pull
request that adds the file, and picks its number from here rather than from the
highest filename it happens to see. `node scripts/queue/migration-numbers.mjs`
reads this table and both migration directories and fails when a number is
claimed twice without being marked `historical`, when a file has no row, when a
row names no file, or when the app mirror and the root disagree.

**This table cannot see a pull request that has not merged.** Two lanes took 167
on the same day (31 Dec 2026), and 168 the same afternoon, because each read the
next free number from the folders and this file. Production's
`public.schema_migrations` is the authority — read it before picking a number,
then add the row here in the same commit as the file.

State is `merged` when the file is on main, `claimed` when it is in an open pull
request. The PR column is `-` where the number predates this ledger. Files that
predate the `<date>_<number>_` convention carry `legacy` in the number column.

| # | File | PR | State |
|---|---|---|---|
| 13 | 20260929_013_master_inventory_activation.sql | - | merged |
| 14 | 20260930_014_viewing_consolidation.sql | - | merged |
| 15 | 20261001_015_viewing_feedback.sql | - | merged |
| 16 | 20261001_016_crm_pipeline_unification.sql | - | merged |
| 17 | 20261001_017_automation_runs.sql | - | merged |
| 18 | 20261002_018_easy_listing_map_sheet.sql | - | merged |
| 19 | 20261002_019_partner_accounts.sql | - | merged |
| 20 | 20261002_020_public_publish_gate.sql | - | merged |
| 21 | 20261003_021_partner_provisioning.sql | - | merged |
| 22 | 20261003_022_no_fabrication_defaults.sql | - | merged |
| 23 | 20261004_023_leads_intake_columns.sql | - | merged |
| 24 | 20261004_024_leads_intake_columns_full.sql | - | merged |
| 25 | 20261004_025_publish_status_standing_default_repair.sql | - | merged |
| 26 | 20261005_026_leads_archived_column.sql `historical` | - | merged |
| 26 | 20261007_026_units_sync_provenance_repair.sql `historical` | - | merged |
| 27 | 20261011_027_owner_listing_intake.sql | - | merged |
| 28 | 20261011_028_role_check_extension.sql | - | merged |
| 29 | 20261012_029_intake_correlation_event_states.sql | - | merged |
| 30 | 20261015_030_register_owner_outreach_workflow.sql | - | merged |
| 31 | 20261019_031_stable_listing_codes.sql | - | merged |
| 32 | 20261019_032_domain_parity_and_code_immutability.sql | - | merged |
| 33 | 20261019_033_owner_outreach_audit_log.sql | - | merged |
| 34 | 20261021_034_owner_outreach_template_softening.sql | - | merged |
| 35 | 20261021_035_listing_self_transition_guard.sql | - | merged |
| 36 | 20261025_036_security_definer_search_path.sql | - | merged |
| 37 | 20261031_037_unified_command_center.sql | - | merged |
| 38 | 20261031_038_inventory_console_column_reconciliation.sql | - | merged |
| 39 | 20261031_039_inventory_console_img_tag_reconciliation.sql | - | merged |
| 40 | 20261101_040_master_inventory_operational_columns.sql | - | merged |
| 41 | 20261101_041_close_view_rls_bypass_and_pii_columns.sql | - | merged |
| 42 | 20261101_042_sheet_writeback_last_contact_date.sql | - | merged |
| 43 | 20261112_043_viewing_dispatch_golden_hour_columns.sql | - | merged |
| 44 | 20261113_044_telegram_role_chat_ids.sql | - | merged |
| 45 | 20261113_045_owner_outreach_claims.sql | - | merged |
| 46 | 20261115_046_client_requests_pipeline.sql | - | merged |
| 47 | 20261115_047_units_views_reproducible.sql | - | merged |
| 48 | 20261115_048_add_ai_scoring_columns.sql | - | merged |
| 49 | 20261115_049_optimistic_locking_public_view_and_queues.sql | - | merged |
| 50 | 20261120_050_email_campaigns_queue.sql | - | merged |
| 51 | 20261120_051_agent_memory_tables.sql | - | merged |
| 52 | 20261120_052_listing_waiting_list.sql | - | merged |
| 53 | 20261120_053_agent_llm_router.sql | - | merged |
| 54 | 20261120_054_super_broker_memory.sql | - | merged |
| 55 | 20261122_055_rag_freshness_ranking.sql | - | merged |
| 56 | 20261122_056_layla_bot_scripts_and_opt_out.sql | - | merged |
| 57 | 20261122_057_layla_bilingual_academy.sql | - | merged |
| 58 | 20261203_058_security_hardening_rls.sql | - | merged |
| 59 | 20261204_059_whatsapp_queue_approval.sql `historical` | - | merged |
| 59 | 20261204_059_whatsapp_queue_expired_status.sql `historical` | - | merged |
| 60 | 20261204_060_activity_journal.sql | - | merged |
| 61 | 20261204_061_hybrid_rag_owner_hunting.sql | - | merged |
| 62 | 20261205_062_client_match_owner_verification.sql | - | merged |
| 63 | 20261211_063_inquiry_listing_reference.sql `historical` | - | merged |
| 63 | 20261211_063_local_heartbeat.sql `historical` | - | merged |
| 64 | 20261211_064_matching_source_tier_cascade.sql | - | merged |
| 65 | 20261214_065_careers_work_mode_hybrid.sql | - | merged |
| 66 | 20261214_066_doc_rag.sql | - | merged |
| 67 | 20261214_067_client_requests_whatsapp_optin.sql | - | merged |
| 69 | 20261214_069_staff_task_module.sql | - | merged |
| 70 | 20261214_070_three_tier_ingestion_pipeline.sql | - | merged |
| 71 | 20261218_071_canonical_numbers_and_lead_stage.sql `historical` | - | merged |
| 71 | 20261218_071_publish_price_sanity_gate.sql `historical` | - | merged |
| 72 | 20261218_072_shared_task_register.sql | - | merged |
| 73 | 20261218_073_listing_change_log.sql | - | merged |
| 74 | 20261218_074_pf_lead_contact_tracking.sql | - | merged |
| 75 | 20261218_075_canonical_numbers_without_dedupe.sql `historical` | - | merged |
| 75 | 20261218_075_pf_listing_reference_index.sql `historical` | - | merged |
| 76 | 20261220_076_broker_listing_sender_identity.sql `historical` | - | merged |
| 76 | 20261220_076_photo_request_log.sql `historical` | - | merged |
| 77 | 20261220_077_admin_keys_vault.sql `historical` | - | merged |
| 77 | 20261220_077_client_followup_hermes.sql `historical` | - | merged |
| 77 | 20261221_077_public_inventory_claim.sql `historical` | - | merged |
| 78 | 20261221_078_setup_bundle_tokens.sql | - | merged |
| 79 | 20261220_079_automation_runs_in_flight_status.sql `historical` | - | merged |
| 79 | 20261221_079_drop_setup_bundle_tokens.sql `historical` | - | merged |
| 80 | 20261221_080_enable_listings_source_tier_rank_trigger.sql | - | merged |
| 81 | 20261221_081_document_listings_tier_invariant.sql | - | merged |
| 82 | 20261221_082_automation_runs_heartbeat.sql | - | merged |
| 83 | 20261221_083_career_applications_archived.sql | - | merged |
| 84 | 20261221_084_career_stage_status_trigger.sql | - | merged |
| 85 | 20261221_085_purge_placeholder_owner_phone.sql | - | merged |
| 86 | 20261221_086_listing_dedupe_index_rpc.sql | - | merged |
| 87 | 20261221_087_tier_ingest_runs_abandoned.sql | - | merged |
| 88 | 20261221_088_dedupe_index_covering_index.sql | - | merged |
| 89 | 20261221_089_broker_pool_partial_index.sql | - | merged |
| 90 | 20261221_090_apply_listing_patches_rpc.sql | - | merged |
| 91 | 20261221_091_dedupe_index_code.sql | - | merged |
| 92 | 20261221_092_listings_code_unique_constraint.sql | - | merged |
| 93 | 20261221_093_dedupe_index_page_rpc.sql | - | merged |
| 94 | 20261221_094_dedupe_index_page_jsonb.sql | - | merged |
| 95 | 20261221_095_patch_rpc_sync_columns.sql | - | merged |
| 96 | 20261222_096_whatsapp_queue_gate.sql | - | merged |
| 97 | 20261222_097_queue_sendable_needs_number.sql | - | merged |
| 98 | 20261222_098_work_queue.sql | - | merged |
| 99 | 20261222_099_automation_runs_handed_off.sql `historical` | - | merged |
| 99 | 20261222_099_retire_dead_bots.sql `historical` | - | merged |
| 100 | 20261222_100_job_last_runs_view.sql | - | merged |
| 101 | 20261222_101_match_relevance_first.sql | - | merged |
| 102 | 20261222_102_training_cycle.sql | - | merged |
| 103 | 20261222_103_pf_lead_numbers_exclude_sellers.sql | - | merged |
| 104 | 20261222_104_suppressed_numbers.sql | - | merged |
| 107 | 20261222_107_training_test_and_signoff.sql | - | merged |
| 111 | 20261222_111_career_applications_photo_url.sql | - | merged |
| 112 | 20261222_112_ingest_progress.sql | - | merged |
| legacy | 011_inventory_os_v2.sql | - | merged |
| legacy | 012_workflow_studio.sql | - | merged |
| legacy | 20250308_career_application_fields.sql | - | merged |
| legacy | 20250309_n8n_lead_idempotency.sql | - | merged |
| legacy | 20260924_rls_hardening.sql | - | merged |
| legacy | 20260928_baseline_repair_dupe_check_hash.sql | - | merged |
| legacy | 20261002_019c_baseline_repair_listings_publish_status.sql | - | merged |
| legacy | 20261003_020a_upsert_target_probe_and_guard.sql | - | merged |
| legacy | 20261003_020b_baseline_repair_profiles_columns.sql | - | merged |
| 105 | 20261222_105_failure_queue.sql | #719 | merged |
| 108 | 20261222_108_queue_executor.sql | - | merged |
| 109 | 20261222_109_queue_retry_reason.sql | - | merged |
| 113 | 20261222_113_requeue_ceiling.sql | - | merged |
| 114 | 20261222_114_left_close_correction.sql | - | merged |
| 115 | 20261222_115_queue_arabic_copy.sql | - | merged |
| 116 | 20261222_116_norm_inventory_text_arabic.sql | #812 | merged |
| 117 | 20261222_117_reclear_arabic_copy.sql | - | merged |
| 118 | 20261222_118_reclear_msa_copy.sql | - | merged |
| 119 | 20261223_119_arabic_must_differ.sql | - | merged |
| 120 | 20261223_120_gap_skips_arabic_sources.sql | - | merged |
| 121 | 20261223_121_gap_only_english_sources.sql | - | merged |
| 122 | 20261223_122_model_malformed_and_real_evidence.sql | #830 | merged |
| 123 | 20261223_123_sunday_list_candidates.sql | #833 | merged |
| 124 | 20261223_124_viewings_lead_fk_set_null.sql | #827 | merged |
| 125 | 20261223_125_mutation_log.sql | #828 | merged |
| 126 | 20261223_126_publish_gate_v2.sql | - | merged |
| 127 | 20261223_127_sunday_list_statement_timeout.sql | #840 | merged |
| 128 | 20261223_128_correct_killed_ingest_runs.sql | - | merged |
| 129 | 20261223_129_claim_units_banded_key.sql | - | merged |
| 130 | 20261223_130_backfill_dedupe_buckets.sql | - | merged |
| 131 | 20261223_131_ingest_correction_merged_count.sql | - | merged |
| 132 | 20261223_132_backfill_owns_its_budget.sql | - | merged |
| 133 | 20261223_133_pc_job_runner.sql | - | merged |
| 134 | 20261224_134_public_inventory_cursor_index.sql | #898 | merged |
| 135 | 20261224_135_hermes_client_reply_queue.sql | #882 | open |
| 136 | 20261224_136_admin_run_requests.sql | #909 | merged |
| 137 | 20261224_137_queue_closed_unverified.sql | #951 | merged |
| 138 | 20261224_138_queue_needs_a_person.sql | - | open |
| 139 | 20261224_139_atomic_whatsapp_sender_claim.sql | - | claimed |
| 140 | 20261224_140_queue_close_needs_a_person.sql | - | open |
| 141 | 20261224_141_automation_runs_no_evidence.sql | - | open |
| 142 | 20261224_142_repair_malformed_listing_media_urls.sql | - | open |
| 143 | 20261224_143_queue_verifies_before_closing.sql | - | open |
| 144 | 20261224_144_queue_merge_cron_prefix_rows.sql | - | open |
| 145 | 20261224_145_agent_executions_parked.sql | - | open |
| 146 | 20261226_146_photo_requests.sql | #1245 | claimed |
| 147 | 20261225_147_listing_reconfirmed_at.sql | 1173 | claimed |
| 149 | 20261220_149_admin_four_levels.sql | #493 | claimed |
| 150 | 20261220_150_admin_query_indexes.sql | #493 | claimed |
| 151 | 20261220_151_lead_listing_link.sql | #493 | claimed |
| 152 | 20261222_152_whatsapp_station_control.sql | #1291 | claimed |
| 148 | 20261222_148_dedupe_index_images.sql | #1289 | claimed |
| 153 | 20261226_153_listing_freshness_anon_grant.sql | - | claimed |
| 154 | 20261226_154_publish_gate_title_and_rent_floor.sql | - | open |
| 155 | 20261226_155_promote_listings_calls_the_current_gate.sql | - | open |
| 156 | 20261227_156_postgres_query_and_index_optimizations.sql | #1478 | open |
| 157 | 20261228_157_push_notifications.sql | #1548 | open |
| 158 | 20261228_158_workflow_studio_dead_project_and_link.sql | #1605 | open |
| 159 | 20261228_159_publish_gate_requires_bedrooms.sql | #1609 | open |
| 160 | 20261230_160_listing_lookup_indexes.sql | #1757 | open |
| 161 | 20261230_161_phone_canonical_gate.sql | #1766 | open |
| 162 | 20261230_162_agent_jobs.sql | - | claimed |
| 163 | 20261230_163_system_state_and_client_memory.sql | #1749 | open |
| 164 | 20261231_164_publish_gate_keeps_live_units.sql | applied to production 2026-12-31, recorded here | open |
| 165 | 20261231_165_whatsapp_drain_lock.sql | #1859 | claimed |
| 166 | 20261231_166_whatsapp_dispatch_jobs.sql | #1866 | claimed |
| 167 | 20261231_167_broker_source_cannot_publish.sql | #TBD | claimed |
