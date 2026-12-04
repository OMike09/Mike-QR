DROP INDEX table_assignments_one_active_per_table;
CREATE UNIQUE INDEX table_assignments_active_per_user ON table_assignments(service_point_id,user_id) WHERE ended_at IS NULL;
