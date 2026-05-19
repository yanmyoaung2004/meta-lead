DATABASE_URL="postgresql://postgres:your_secure_password@localhost:5432/mydb?schema=public"
docker exec -it local-postgres createdb -U postgres mydb

docker run --name local-postgres -e POSTGRES_PASSWORD=ymanig -p 5432:5432 -d postgres:latest
docker run -d --name my-redis -p 6379:6379 redis

<!-- db check -->

npx prisma mydb push
npx prisma generate
docker exec -it local-postgres psql -U postgres -d mydb -c "\dt" //table check

<!-- development phase data -->

Session Development plan from PROJECT.md
Continue opencode -s ses_1cb3c5d4dffeVGYazcX5bV9hvF

Session Development plan from PROJECT.md
Continue opencode -s ses_1cb3c5d4dffeVGYazcX5bV9hvF

<!-- ngrok server  -->

ngrok http 3000

<!-- Thing to check -->

worker -> Idempotency check -> disable now
MetaLeadAdsService -> fetchLeadData -> disable now

<!-- lead sample data -->

const data = {

```created_time: "2026-05-18T06:00:00+0000",
id: "lead_987654321012",
ad_id: "ad_111122223333",
form_id: "form_888877776666",
field_data: [
{
name: "full_name",
values: ["John Doe"],
},
{
name: "email",
values: ["johndoe@example.com"],
},
{
name: "phone_number",
values: ["+15555550123"],
},
{
name: "city",
values: ["Mandalay"],
},
],
};
```
