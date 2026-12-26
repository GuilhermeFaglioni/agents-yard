# Só compila o runner; o binário sai com `docker build --output` e roda fora do container.
FROM golang:1.23-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /agents-yard-runner .
FROM scratch
COPY --from=build /agents-yard-runner /agents-yard-runner
