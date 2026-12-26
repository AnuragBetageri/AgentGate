-- Isolated database and least-privilege read-only role for demo-mcp-postgres.
-- Prevents the demo upstream from connecting to AgentGate's own database.
CREATE ROLE demo_reader LOGIN PASSWORD 'demo_reader_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE agentgate_demo OWNER agentgate;

REVOKE ALL ON DATABASE agentgate FROM PUBLIC;
REVOKE ALL ON DATABASE agentgate_demo FROM PUBLIC;
GRANT CONNECT ON DATABASE agentgate_demo TO demo_reader;

\connect agentgate_demo

CREATE TABLE sample_orders (
  id integer PRIMARY KEY,
  customer_name text NOT NULL,
  status text NOT NULL,
  total_cents integer NOT NULL
);

INSERT INTO sample_orders (id, customer_name, status, total_cents) VALUES
  (1, 'Acme Corp', 'paid', 12500),
  (2, 'Northwind Ltd', 'pending', 4800),
  (3, 'Contoso LLC', 'shipped', 9900);

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO demo_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO demo_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO demo_reader;
