INSERT INTO roles(code,label,scope,description) VALUES('supplier','Fournisseur','platform','Accès au portail fournisseur uniquement');
CREATE TABLE supplier_profiles (
 user_id uuid PRIMARY KEY REFERENCES users(id), company text NOT NULL, contact text NOT NULL,
 phone text NOT NULL DEFAULT '', whatsapp text NOT NULL DEFAULT '', address text NOT NULL DEFAULT '',
 categories text NOT NULL DEFAULT '', commercial_info text NOT NULL DEFAULT ''
);
CREATE TABLE supplier_account_links (
 user_id uuid NOT NULL REFERENCES supplier_profiles(user_id), supplier_id uuid NOT NULL REFERENCES venue_suppliers(id),
 share_reserve boolean NOT NULL DEFAULT false, PRIMARY KEY(user_id,supplier_id), UNIQUE(supplier_id)
);
