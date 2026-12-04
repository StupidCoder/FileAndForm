#include "alpha_wrap.hpp"
#include <cstdint>
#include <vector>

namespace {
struct WrapResult {
  std::vector<float> positions;
  std::vector<uint32_t> indices;
};
}

extern "C" {
WrapResult* wrap_mesh(const float* positions, const uint32_t* indices, int index_count,
                      double alpha, double offset) {
  std::vector<aw::Triangle> soup;
  soup.reserve(index_count / 3);
  for (int i = 0; i < index_count; i += 3) {
    const float* a = positions + indices[i] * 3;
    const float* b = positions + indices[i + 1] * 3;
    const float* c = positions + indices[i + 2] * 3;
    soup.push_back({aw::Vec3{a[0], a[1], a[2]}, aw::Vec3{b[0], b[1], b[2]}, aw::Vec3{c[0], c[1], c[2]}});
  }
  auto mesh = aw::alpha_wrap(soup, alpha, offset);
  if (mesh.F.empty()) return nullptr;
  auto* result = new WrapResult;
  result->positions.reserve(mesh.V.size() * 3);
  result->indices.reserve(mesh.F.size() * 3);
  for (const auto& v : mesh.V) {
    result->positions.push_back(static_cast<float>(v.x));
    result->positions.push_back(static_cast<float>(v.y));
    result->positions.push_back(static_cast<float>(v.z));
  }
  for (const auto& f : mesh.F) {
    for (const auto i : f) result->indices.push_back(static_cast<uint32_t>(i));
  }
  return result;
}

const float* wrap_positions(const WrapResult* result) { return result->positions.data(); }
const uint32_t* wrap_indices(const WrapResult* result) { return result->indices.data(); }
int wrap_vertex_count(const WrapResult* result) { return result->positions.size() / 3; }
int wrap_index_count(const WrapResult* result) { return result->indices.size(); }
void wrap_release(WrapResult* result) { delete result; }
}
