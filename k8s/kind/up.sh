#!/usr/bin/env bash
# Runs eshop on a local kind cluster:
#   1. creates the cluster with ingress-nginx and metrics-server (for HPA)
#   2. builds the images and loads them into the cluster
#   3. applies k8s/overlays/kind and waits for the rollout
#
#   k8s/kind/up.sh            then open http://shop.localhost
#   kind delete cluster --name eshop
#
# Needs docker, kind and kubectl. Allow about 6 GB of memory for Docker.
set -euo pipefail
cd "$(dirname "$0")/../.."

CLUSTER=eshop
SERVICES=(auth-service product-service order-service payment-service
  notification-service analytics-service realtime-service api-gateway)

if ! kind get clusters | grep -qx "$CLUSTER"; then
  kind create cluster --config k8s/kind/cluster.yaml
  kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.12.1/deploy/static/provider/kind/deploy.yaml
  kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.7.2/components.yaml
  # kind's kubelets use self-signed certificates.
  kubectl -n kube-system patch deployment metrics-server --type=json \
    -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
  kubectl -n ingress-nginx wait --for=condition=ready pod \
    --selector=app.kubernetes.io/component=controller --timeout=180s
fi

for service in "${SERVICES[@]}"; do
  docker build -f docker/service.Dockerfile --build-arg SERVICE="$service" \
    -t "eshop/$service:local" .
done
docker build -f docker/service.Dockerfile --target tools -t eshop/tools:local .
# The frontends call the API on their own origin through the Ingress.
docker build -f docker/next.Dockerfile --build-arg APP=user-ui \
  --build-arg NEXT_PUBLIC_SERVER_URI=http://shop.localhost \
  --build-arg NEXT_PUBLIC_USER_UI_LINK=http://shop.localhost \
  --build-arg MEDIA_URL=http://media.localhost/product-images \
  -t eshop/user-ui:kind .
docker build -f docker/next.Dockerfile --build-arg APP=seller-ui \
  --build-arg NEXT_PUBLIC_SERVER_URI=http://seller.localhost \
  --build-arg NEXT_PUBLIC_USER_UI_LINK=http://shop.localhost \
  --build-arg MEDIA_URL=http://media.localhost/product-images \
  -t eshop/seller-ui:kind .

images=(eshop/tools:local eshop/user-ui:kind eshop/seller-ui:kind)
for service in "${SERVICES[@]}"; do images+=("eshop/$service:local"); done
kind load docker-image --name "$CLUSTER" "${images[@]}"

kubectl apply -k k8s/overlays/kind
kubectl -n eshop wait --for=condition=complete job/migrate --timeout=600s
kubectl -n eshop rollout status deployment --timeout=600s
echo "Ready: http://shop.localhost  http://seller.localhost  http://mail.localhost"
