# Furroland is a static site: every file in this folder is served as-is.
# Listens on 8000 so a reverse proxy on the same Docker network (Caddy) can
# forward to furroland:8000 — see compose.yaml.
FROM nginx:alpine

COPY . /usr/share/nginx/html

RUN printf 'server {\n    listen 8000;\n    root /usr/share/nginx/html;\n    index index.html;\n}\n' \
    > /etc/nginx/conf.d/default.conf

EXPOSE 8000
