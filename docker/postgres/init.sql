-- Dev and test setup (TD §4.1 "Roles"). Runs once, as the postgres superuser,
-- when the container starts on an empty volume. Passwords are dev-only.
--
-- fav_owner: owns the databases and runs migrations. CREATEDB lets the test
--            harness create fav_test_template and clone it per test file.
-- fav_app:   used by the API and the worker. DML only, no DDL.

\set ON_ERROR_STOP on

create role fav_owner login createdb password 'fav_owner';
create role fav_app login password 'fav_app';

-- Default privileges are stored per database. Setting them in template1 means
-- every database created later inherits them: fav, fav_test, and the test
-- harness's fav_test_template and its clones.
\connect template1

alter default privileges for role fav_owner
  grant select, insert, update, delete on tables to fav_app;

alter default privileges for role fav_owner
  grant usage, select on sequences to fav_app;

-- Schemas fav_owner creates later (pg-boss's pgboss) are usable by fav_app too.
alter default privileges for role fav_owner
  grant usage on schemas to fav_app;

\connect postgres

-- The owner of a database also owns its public schema (pg_database_owner),
-- so fav_owner can create tables and trusted extensions like pg_trgm there.
-- Since PostgreSQL 15, other roles can't create objects in public.
create database fav owner fav_owner;
create database fav_test owner fav_owner;
