CREATE TABLE context_vocabulary (
 scope text NOT NULL, activity text NOT NULL, category text NOT NULL, task text NOT NULL,
 singular text NOT NULL CHECK(length(singular) BETWEEN 1 AND 60), plural text NOT NULL CHECK(length(plural) BETWEEN 1 AND 60),
 PRIMARY KEY(scope,activity,category,task)
);
