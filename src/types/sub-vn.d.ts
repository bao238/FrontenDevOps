declare module "sub-vn" {
  export interface VnProvince {
    code: string;
    name: string;
    unit: string;
  }

  export interface VnDistrict {
    code: string;
    name: string;
    unit: string;
    province_code: string;
    province_name: string;
    full_name: string;
  }

  export interface VnWard {
    code: string;
    name: string;
    unit: string;
    district_code: string;
    district_name: string;
    province_code: string;
    province_name: string;
    full_name: string;
  }

  export function getProvinces(): VnProvince[];
  export function getDistricts(): VnDistrict[];
  export function getWards(): VnWard[];
  export function getDistrictsByProvinceCode(provinceCode: string): VnDistrict[];
  export function getWardsByDistrictCode(districtCode: string): VnWard[];
  export function getWardsByProvinceCode(provinceCode: string): VnWard[];
}
