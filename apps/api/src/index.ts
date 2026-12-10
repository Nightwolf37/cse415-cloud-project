import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { FederatedAwsS3Presigner } from "./services/aws-s3.js";
import { FirestoreStudyRepository } from "./services/firestore.js";

const config = loadConfig();
const repo = new FirestoreStudyRepository(config.gcpProjectId);
const s3Presigner = new FederatedAwsS3Presigner({
  awsRegion: config.awsRegion,
  bucket: config.awsS3Bucket,
  roleArn: config.awsPresignerRoleArn,
});

const app = buildApp({ config, repo, s3Presigner });

app
  .listen({ port: config.port, host: "0.0.0.0" })
  .then((address) => {
    app.log.info({ address }, "StudyNest API listening");
  })
  .catch((err) => {
    app.log.error(err, "Failed to start StudyNest API");
    process.exit(1);
  });
